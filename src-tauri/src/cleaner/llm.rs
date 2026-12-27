use crate::cleaner::platform::env_path;
use crate::cleaner::types::{AiCandidate, AiVerdict, LlmAnalyzeResult, LlmConfig};
use reqwest::Client;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::sync::OnceLock;
use std::time::Duration;
use tokio::sync::watch;

const CANDIDATES_PER_REQUEST: usize = 8;
const MAX_OUTPUT_TOKENS: u32 = 4096;
const PROTOCOL_OPENAI: &str = "openai";
const PROTOCOL_OPENAI_RESPONSES: &str = "openai-responses";
const PROTOCOL_ANTHROPIC: &str = "anthropic";
const PROTOCOL_GEMINI: &str = "gemini";
const PROTOCOL_OLLAMA: &str = "ollama";

const SYSTEM_PROMPT: &str = include_str!("../../../shared/llm-system-prompt.txt");

static ANALYSIS_CANCEL: OnceLock<watch::Sender<bool>> = OnceLock::new();

fn analysis_cancel_channel() -> &'static watch::Sender<bool> {
  ANALYSIS_CANCEL.get_or_init(|| watch::channel(false).0)
}

pub fn cancel_analysis() {
  let _ = analysis_cancel_channel().send(true);
}

fn reset_analysis_cancel() {
  let _ = analysis_cancel_channel().send(false);
}

fn analysis_cancelled() -> bool {
  *analysis_cancel_channel().borrow()
}

async fn wait_for_cancel(mut receiver: watch::Receiver<bool>) {
  while !*receiver.borrow() {
    if receiver.changed().await.is_err() {
      return;
    }
  }
}

const CANCELLED_MESSAGE: &str = "已停止 AI 研判。";

fn protocol_name(config: &LlmConfig) -> Result<&'static str, String> {
  match config.protocol.trim().to_lowercase().as_str() {
    "" | "openai" | "openai-compatible" | "openai-chat" => Ok(PROTOCOL_OPENAI),
    "openai-responses" | "openai-responses-api" | "responses" => Ok(PROTOCOL_OPENAI_RESPONSES),
    "anthropic" | "anthropic-messages" | "claude" => Ok(PROTOCOL_ANTHROPIC),
    "gemini" | "gemini-api" | "google-gemini" => Ok(PROTOCOL_GEMINI),
    "ollama" => Ok(PROTOCOL_OLLAMA),
    other => Err(format!("不支持的接口协议：{other}")),
  }
}

fn chat_url(config: &LlmConfig) -> Result<String, String> {
  match protocol_name(config)? {
    PROTOCOL_OLLAMA => Ok(format!("{}/api/chat", ollama_base(&config.endpoint)?)),
    PROTOCOL_OPENAI_RESPONSES => Ok(format!("{}/responses", api_base(&config.endpoint)?)),
    PROTOCOL_ANTHROPIC => Ok(format!("{}/v1/messages", anthropic_base(&config.endpoint)?)),
    PROTOCOL_GEMINI => Ok(format!(
      "{}/models/{}:generateContent",
      gemini_base(&config.endpoint)?,
      gemini_model(&config.model)?
    )),
    _ => Ok(format!("{}/chat/completions", api_base(&config.endpoint)?)),
  }
}

fn models_url(config: &LlmConfig) -> Result<String, String> {
  match protocol_name(config)? {
    PROTOCOL_OLLAMA => Ok(format!("{}/api/tags", ollama_base(&config.endpoint)?)),
    PROTOCOL_ANTHROPIC => Ok(format!("{}/v1/models", anthropic_base(&config.endpoint)?)),
    PROTOCOL_GEMINI => Ok(format!("{}/models", gemini_base(&config.endpoint)?)),
    _ => Ok(format!("{}/models", api_base(&config.endpoint)?)),
  }
}

fn api_base(endpoint: &str) -> Result<String, String> {
  let mut endpoint = endpoint.trim().trim_end_matches('/');

  if endpoint.is_empty() {
    return Err("请先填写 LLM 接口地址。".into());
  }

  if !(endpoint.starts_with("https://") || endpoint.starts_with("http://")) {
    return Err("LLM 接口地址必须以 https:// 或 http:// 开头。".into());
  }

  for suffix in [
    "/chat/completions",
    "/responses",
    "/messages",
    "/models",
    "/api/chat",
    "/api/tags",
  ] {
    if let Some(base) = endpoint.strip_suffix(suffix) {
      endpoint = base.trim_end_matches('/');
      break;
    }
  }

  Ok(endpoint.to_string())
}

fn ollama_base(endpoint: &str) -> Result<String, String> {
  let mut base = api_base(endpoint)?;
  for suffix in ["/v1", "/api"] {
    if let Some(stripped) = base.strip_suffix(suffix) {
      base = stripped.trim_end_matches('/').to_string();
      break;
    }
  }
  Ok(base)
}

fn anthropic_base(endpoint: &str) -> Result<String, String> {
  let base = api_base(endpoint)?;
  Ok(
    base
      .strip_suffix("/v1")
      .unwrap_or(&base)
      .trim_end_matches('/')
      .to_string(),
  )
}

fn gemini_base(endpoint: &str) -> Result<String, String> {
  let base = api_base(endpoint)?;
  if base.ends_with("/v1beta") || base.ends_with("/v1") {
    Ok(base)
  } else {
    Ok(format!("{base}/v1beta"))
  }
}

fn gemini_model(model: &str) -> Result<&str, String> {
  let model = model.trim().trim_start_matches("models/");
  if model.is_empty() {
    Err("请先填写模型名称。".into())
  } else {
    Ok(model)
  }
}

fn build_client(config: &LlmConfig, timeout: Duration) -> Result<Client, String> {
  if let Some(error) = insecure_key_endpoint(config) {
    return Err(error);
  }

  let mut builder = Client::builder()
    .timeout(timeout)
    .user_agent(format!("PurgePop/{}", env!("CARGO_PKG_VERSION")));

  if let Some(proxy) = config
    .proxy
    .as_deref()
    .map(str::trim)
    .filter(|proxy| !proxy.is_empty())
  {
    let proxy = reqwest::Proxy::all(proxy).map_err(|error| format!("代理地址无效：{error}"))?;
    builder = builder.proxy(proxy);
  }

  builder
    .build()
    .map_err(|error| format!("无法初始化 HTTP 客户端：{error}"))
}

fn endpoint_host(endpoint: &str) -> Option<String> {
  let rest = endpoint
    .trim()
    .to_lowercase();
  let rest = rest
    .strip_prefix("http://")
    .or_else(|| rest.strip_prefix("https://"))?;
  let authority = rest.split('/').next().unwrap_or("");
  if authority.starts_with('[') {
    return authority
      .split(']')
      .next()
      .map(|host| format!("{host}]"));
  }
  Some(authority.split(':').next().unwrap_or("").to_string())
}

/// 明文 http 端点且已填写 API Key 时拒绝发送，避免 Key 以明文在网络上传输。
fn insecure_key_endpoint(config: &LlmConfig) -> Option<String> {
  let endpoint = config.endpoint.trim().to_lowercase();
  if !endpoint.starts_with("http://") || config.api_key.trim().is_empty() {
    return None;
  }
  let host = endpoint_host(&endpoint)?;
  let local = matches!(
    host.as_str(),
    "localhost" | "127.0.0.1" | "::1" | "[::1]" | "0.0.0.0"
  ) || host.ends_with(".local");
  if local {
    None
  } else {
    Some(
      "接口地址使用明文 http:// 且已填写 API Key，为避免 Key 明文传输，请改用 https:// 或本机地址。"
        .into(),
    )
  }
}

fn request_headers(
  request: reqwest::RequestBuilder,
  config: &LlmConfig,
  protocol: &str,
) -> reqwest::RequestBuilder {
  let api_key = config.api_key.trim();
  match protocol {
    PROTOCOL_ANTHROPIC => {
      let request = request.header("anthropic-version", "2023-06-01");
      if api_key.is_empty() {
        request
      } else {
        request.header("x-api-key", api_key)
      }
    }
    PROTOCOL_GEMINI => {
      if api_key.is_empty() {
        request
      } else {
        request.header("x-goog-api-key", api_key)
      }
    }
    _ => {
      if api_key.is_empty() {
        request
      } else {
        request.bearer_auth(api_key)
      }
    }
  }
}

async fn response_error(response: reqwest::Response) -> String {
  let status = response.status();
  let body = response.text().await.unwrap_or_default();
  let detail = serde_json::from_str::<Value>(&body)
    .ok()
    .and_then(|value| {
      value
        .pointer("/error/message")
        .and_then(Value::as_str)
        .or_else(|| value.get("error").and_then(Value::as_str))
        .map(str::to_string)
    })
    .unwrap_or_else(|| body.chars().take(300).collect());

  if detail.trim().is_empty() {
    format!("LLM 请求失败（HTTP {}）", status.as_u16())
  } else {
    format!("LLM 请求失败（HTTP {}）：{}", status.as_u16(), detail)
  }
}

fn text_from_content(value: &Value) -> Option<String> {
  match value {
    Value::String(text) => Some(text.clone()),
    Value::Array(parts) => {
      let mut text = String::new();
      let mut found = false;
      for part in parts {
        if part.get("thought").and_then(Value::as_bool) == Some(true) {
          continue;
        }
        if let Some(piece) = part.get("text").and_then(Value::as_str) {
          text.push_str(piece);
          found = true;
        }
      }
      found.then_some(text)
    }
    Value::Object(map) => {
      if map.get("thought").and_then(Value::as_bool) == Some(true) {
        return None;
      }
      map
        .get("text")
        .and_then(Value::as_str)
        .map(str::to_string)
        .or_else(|| map.get("content").and_then(text_from_content))
    }
    _ => None,
  }
}

fn completion_content(protocol: &str, value: &Value) -> Option<String> {
  match protocol {
    PROTOCOL_OPENAI => value
      .pointer("/choices/0/message/content")
      .and_then(text_from_content),
    PROTOCOL_OLLAMA => value
      .pointer("/message/content")
      .and_then(text_from_content),
    PROTOCOL_OPENAI_RESPONSES => value
      .get("output_text")
      .and_then(text_from_content)
      .or_else(|| {
        let output = value.get("output")?.as_array()?;
        let mut text = String::new();
        let mut found = false;
        for item in output {
          let item_type = item.get("type").and_then(Value::as_str);
          if item_type.is_some_and(|kind| kind != "message") {
            continue;
          }
          if let Some(content) = item.get("content") {
            if let Some(piece) = text_from_content(content) {
              text.push_str(&piece);
              found = true;
            }
          }
        }
        found.then_some(text)
      }),
    PROTOCOL_ANTHROPIC => value.get("content").and_then(text_from_content),
    PROTOCOL_GEMINI => value
      .pointer("/candidates/0/content/parts")
      .and_then(text_from_content),
    _ => None,
  }
}

fn sanitize_path(path: &str) -> String {
  let Some(profile) = env_path("USERPROFILE") else {
    return path.to_string();
  };

  let profile_text = profile.to_string_lossy();
  let prefix = profile_text.trim_end_matches('\\');

  if let Some(head) = path.get(..prefix.len()) {
    if head.eq_ignore_ascii_case(prefix) {
      return format!("%USERPROFILE%{}", &path[prefix.len()..]);
    }
  }

  path.to_string()
}

fn candidate_payload(candidate: &AiCandidate) -> Value {
  json!({
    "id": candidate.id,
    "name": candidate.name,
    "path": sanitize_path(&candidate.path),
    "kind": candidate.kind,
    "source": candidate.source,
    "risk": candidate.risk,
    "sizeMB": ((candidate.size_bytes as f64 / 1_048_576.0) * 100.0).round() / 100.0,
    "fileCount": candidate.file_count,
    "ageDays": candidate.age_days,
    "extension": candidate.extension,
  })
}

fn balanced_json_slice(text: &str, start: usize) -> Option<&str> {
  let bytes = text.as_bytes();
  let open = *bytes.get(start)?;
  let close = match open {
    b'{' => b'}',
    b'[' => b']',
    _ => return None,
  };
  let mut depth = 0i32;
  let mut in_string = false;
  let mut escaped = false;

  for (offset, byte) in bytes[start..].iter().enumerate() {
    if in_string {
      if escaped {
        escaped = false;
      } else if *byte == b'\\' {
        escaped = true;
      } else if *byte == b'"' {
        in_string = false;
      }
      continue;
    }

    match *byte {
      b'"' => in_string = true,
      b if b == open => depth += 1,
      b if b == close => {
        depth -= 1;
        if depth == 0 {
          return Some(&text[start..=start + offset]);
        }
      }
      _ => {}
    }
  }

  None
}

fn extract_json_values(text: &str) -> Vec<Value> {
  let mut values = Vec::new();

  if let Ok(value) = serde_json::from_str::<Value>(text.trim()) {
    values.push(value);
  }

  for (index, byte) in text.as_bytes().iter().enumerate() {
    if *byte != b'{' && *byte != b'[' {
      continue;
    }

    let Some(slice) = balanced_json_slice(text, index) else {
      continue;
    };
    let Ok(value) = serde_json::from_str::<Value>(slice) else {
      continue;
    };

    if !values.iter().any(|existing| existing == &value) {
      values.push(value);
    }
  }

  values
}

fn value_id(value: &Value) -> Option<&str> {
  ["id", "candidateId", "candidate_id"]
    .iter()
    .find_map(|key| value.get(key).and_then(Value::as_str))
}

fn verdict_items(value: &Value) -> Vec<Value> {
  match value {
    Value::Array(items) => items.clone(),
    Value::Object(map) => {
      for key in ["results", "verdicts", "items", "data", "result", "output"] {
        if let Some(child) = map.get(key) {
          let items = verdict_items(child);
          if !items.is_empty() {
            return items;
          }
        }
      }

      if value_id(value).is_some() {
        return vec![value.clone()];
      }

      let mut mapped = Vec::new();
      for (key, item) in map {
        let Some(object) = item.as_object() else {
          continue;
        };
        if !["verdict", "reason", "confidence", "risk"]
          .iter()
          .any(|field| object.contains_key(*field))
        {
          continue;
        }

        let mut item = item.clone();
        if let Some(object) = item.as_object_mut() {
          object.insert("id".into(), Value::String(key.clone()));
        }
        mapped.push(item);
      }
      mapped
    }
    _ => Vec::new(),
  }
}

fn normalize_verdict(value: &str) -> &'static str {
  match value.trim().to_lowercase().as_str() {
    "delete" | "remove" | "clean" | "suggest_delete" | "建议清理" | "清理" | "删除" => {
      "delete"
    }
    "keep" | "retain" | "建议保留" | "保留" => "keep",
    _ => "review",
  }
}

fn normalize_risk(value: Option<&Value>) -> &'static str {
  match value
    .and_then(Value::as_str)
    .unwrap_or("medium")
    .trim()
    .to_lowercase()
    .as_str()
  {
    "low" | "低" | "低风险" => "low",
    "high" | "高" | "高风险" => "high",
    _ => "medium",
  }
}

fn parse_confidence(value: Option<&Value>) -> f64 {
  let raw = match value {
    Some(Value::Number(number)) => number.as_f64().unwrap_or(0.5),
    Some(Value::String(text)) => {
      let text = text.trim();
      let percent = text.ends_with('%');
      let parsed = text
        .trim_end_matches('%')
        .trim()
        .parse::<f64>()
        .unwrap_or(0.5);
      if percent {
        parsed / 100.0
      } else {
        parsed
      }
    }
    _ => 0.5,
  };

  let normalized = if raw > 1.0 && raw <= 100.0 {
    raw / 100.0
  } else {
    raw
  };
  normalized.clamp(0.0, 1.0)
}

fn item_reason(item: &Value) -> String {
  let raw = item
    .get("reason")
    .or_else(|| item.get("reasoning"))
    .or_else(|| item.get("explanation"))
    .or_else(|| item.get("summary"));

  let text = match raw {
    Some(Value::String(text)) => text.clone(),
    Some(Value::Array(parts)) => parts
      .iter()
      .filter_map(Value::as_str)
      .collect::<Vec<_>>()
      .join(" "),
    Some(value) => value.to_string(),
    None => String::new(),
  };
  let text = text.trim().chars().take(180).collect::<String>();

  if text.is_empty() {
    "模型未给出原因".into()
  } else {
    text
  }
}

pub fn parse_verdicts(content: &str, candidates: &[AiCandidate]) -> Result<Vec<AiVerdict>, String> {
  if content.trim().is_empty() {
    return Err("模型返回了空内容，可能输出被截断或模型不支持 JSON 输出。".into());
  }

  let values = extract_json_values(content);
  if values.is_empty() {
    return Err("AI 返回内容不是合法 JSON，请重试或更换支持 JSON 输出的模型。".into());
  }

  let valid_ids: HashSet<&str> = candidates
    .iter()
    .map(|candidate| candidate.id.as_str())
    .collect();
  let mut parsed: HashMap<String, AiVerdict> = HashMap::new();

  for value in values {
    for item in verdict_items(&value) {
      let Some(id) = value_id(&item) else {
        continue;
      };
      if !valid_ids.contains(id) || parsed.contains_key(id) {
        continue;
      }

      parsed.insert(
        id.to_string(),
        AiVerdict {
          id: id.to_string(),
          verdict: normalize_verdict(
            item
              .get("verdict")
              .and_then(Value::as_str)
              .unwrap_or("review"),
          )
          .into(),
          confidence: parse_confidence(item.get("confidence")),
          reason: item_reason(&item),
          risk: normalize_risk(item.get("risk")).into(),
        },
      );
    }
  }

  let verdicts: Vec<AiVerdict> = candidates
    .iter()
    .filter_map(|candidate| parsed.remove(&candidate.id))
    .collect();

  if verdicts.is_empty() {
    return Err("AI 返回内容中没有可用的研判结果。".into());
  }

  Ok(verdicts)
}

async fn request_completion(
  client: &Client,
  url: &str,
  config: &LlmConfig,
  messages: Vec<Value>,
  max_tokens: u32,
  json_output: bool,
  cancellable: bool,
) -> Result<String, String> {
  let protocol = protocol_name(config)?;
  let system = messages
    .iter()
    .filter(|message| message.get("role").and_then(Value::as_str) == Some("system"))
    .filter_map(|message| message.get("content").and_then(Value::as_str))
    .collect::<Vec<_>>()
    .join("\n\n");
  let dialog: Vec<Value> = messages
    .iter()
    .filter(|message| message.get("role").and_then(Value::as_str) != Some("system"))
    .map(|message| {
      json!({
        "role": message.get("role").and_then(Value::as_str).unwrap_or("user"),
        "content": message.get("content").and_then(Value::as_str).unwrap_or("")
      })
    })
    .collect();

  let body = match protocol {
    PROTOCOL_OLLAMA => {
      let mut body = json!({
        "model": config.model.trim(),
        "messages": messages,
        "stream": false,
        "options": {
          "temperature": 0.1,
          "num_predict": max_tokens
        }
      });
      if json_output {
        body["format"] = Value::String("json".into());
      }
      body
    }
    PROTOCOL_OPENAI => json!({
      "model": config.model.trim(),
      "messages": messages,
      "temperature": 0.1,
      "stream": false,
      "max_tokens": max_tokens
    }),
    PROTOCOL_OPENAI_RESPONSES => {
      let mut body = json!({
        "model": config.model.trim(),
        "input": dialog,
        "max_output_tokens": max_tokens
      });
      if !system.is_empty() {
        body["instructions"] = Value::String(system);
      }
      body
    }
    PROTOCOL_ANTHROPIC => {
      let mut body = json!({
        "model": config.model.trim(),
        "max_tokens": max_tokens,
        "messages": dialog
      });
      if !system.is_empty() {
        body["system"] = Value::String(system);
      }
      body
    }
    PROTOCOL_GEMINI => {
      let contents: Vec<Value> = dialog
        .iter()
        .map(|message| {
          let role = match message.get("role").and_then(Value::as_str) {
            Some("assistant") => "model",
            _ => "user",
          };
          json!({
            "role": role,
            "parts": [{
              "text": message.get("content").and_then(Value::as_str).unwrap_or("")
            }]
          })
        })
        .collect();
      let mut generation_config = json!({
        "temperature": 0.1,
        "maxOutputTokens": max_tokens
      });
      if json_output {
        generation_config["responseMimeType"] = Value::String("application/json".into());
      }
      let mut body = json!({
        "contents": contents,
        "generationConfig": generation_config
      });
      if !system.is_empty() {
        body["systemInstruction"] = json!({
          "parts": [{ "text": system }]
        });
      }
      body
    }
    _ => json!({
      "model": config.model.trim(),
      "messages": messages,
      "temperature": 0.1,
      "stream": false,
      "max_tokens": max_tokens
    }),
  };

  let request = request_headers(client.post(url).json(&body), config, protocol);
  let response = if cancellable {
    let receiver = analysis_cancel_channel().subscribe();
    if *receiver.borrow() {
      return Err(CANCELLED_MESSAGE.into());
    }
    tokio::select! {
      result = request.send() => result.map_err(|error| format!("无法连接 LLM 接口：{error}"))?,
      _ = wait_for_cancel(receiver) => return Err(CANCELLED_MESSAGE.into()),
    }
  } else {
    request
      .send()
      .await
      .map_err(|error| format!("无法连接 LLM 接口：{error}"))?
  };

  if cancellable && analysis_cancelled() {
    return Err(CANCELLED_MESSAGE.into());
  }

  if !response.status().is_success() {
    return Err(response_error(response).await);
  }

  let value: Value = response
    .json()
    .await
    .map_err(|error| format!("LLM 返回的不是有效 JSON：{error}"))?;
  let content = completion_content(protocol, &value).ok_or_else(|| {
    match protocol {
      PROTOCOL_OPENAI => "LLM 响应中没有 choices[0].message.content。",
      PROTOCOL_OLLAMA => "Ollama 响应中没有 message.content。",
      PROTOCOL_OPENAI_RESPONSES => "OpenAI Responses 响应中没有 output_text 或 output 内容。",
      PROTOCOL_ANTHROPIC => "Anthropic 响应中没有 content 文本。",
      PROTOCOL_GEMINI => "Gemini 响应中没有 candidates[0].content.parts 文本。",
      _ => "LLM 响应中没有可用文本。",
    }
    .to_string()
  })?;

  if cancellable && analysis_cancelled() {
    return Err(CANCELLED_MESSAGE.into());
  }

  Ok(content)
}

async fn analyze_chunk(
  client: &Client,
  url: &str,
  config: &LlmConfig,
  candidates: &[AiCandidate],
) -> Result<Vec<AiVerdict>, String> {
  let payload = json!({
    "candidates": candidates.iter().map(candidate_payload).collect::<Vec<_>>()
  });
  let system = json!({ "role": "system", "content": SYSTEM_PROMPT });
  let user = json!({ "role": "user", "content": payload.to_string() });
  let content = request_completion(
    client,
    url,
    config,
    vec![system.clone(), user.clone()],
    MAX_OUTPUT_TOKENS,
    true,
    true,
  )
  .await?;

  match parse_verdicts(&content, candidates) {
    Ok(verdicts) => Ok(verdicts),
    Err(first_error) => {
      let correction = "上一次输出无法解析为合法 JSON。请重新输出：只包含一个 JSON 对象，格式为 {\"results\":[...]}，覆盖全部候选 id，不要 Markdown，也不要解释。";
      let messages = if content.trim().is_empty() {
        vec![
          system,
          json!({ "role": "user", "content": format!("{}\n\n{}", payload, correction) }),
        ]
      } else {
        vec![
          system,
          user,
          json!({ "role": "assistant", "content": content }),
          json!({ "role": "user", "content": correction }),
        ]
      };
      let content =
        request_completion(client, url, config, messages, MAX_OUTPUT_TOKENS, true, true).await?;
      parse_verdicts(&content, candidates)
        .map_err(|second_error| format!("{first_error}（已自动重试；{second_error}）"))
    }
  }
}

pub async fn analyze(
  config: &LlmConfig,
  candidates: &[AiCandidate],
) -> Result<LlmAnalyzeResult, String> {
  reset_analysis_cancel();
  if candidates.is_empty() {
    return Err("没有待研判的候选项。".into());
  }

  if config.model.trim().is_empty() {
    return Err("请先填写模型名称。".into());
  }

  let url = chat_url(config)?;
  let client = build_client(config, Duration::from_secs(120))?;
  let mut by_id: HashMap<String, AiVerdict> = HashMap::new();
  let mut warnings: Vec<String> = Vec::new();
  let mut skipped = 0usize;
  let started = std::time::Instant::now();
  let total_deadline = Duration::from_secs(600);

  for (index, chunk) in candidates.chunks(CANDIDATES_PER_REQUEST).enumerate() {
    if analysis_cancelled() {
      return Err(CANCELLED_MESSAGE.into());
    }
    if started.elapsed() > total_deadline {
      let remaining = candidates.len() - index * CANDIDATES_PER_REQUEST;
      skipped += remaining;
      warnings.push(format!(
        "研判超过总时限，剩余 {remaining} 项已跳过。"
      ));
      break;
    }

    match analyze_chunk(&client, &url, config, chunk).await {
      Ok(verdicts) => {
        for verdict in verdicts {
          by_id.entry(verdict.id.clone()).or_insert(verdict);
        }
      }
      Err(error) => {
        if error == CANCELLED_MESSAGE {
          return Err(error);
        }
        skipped += chunk.len();
        if warnings.len() < 5 {
          warnings.push(format!(
            "第 {} 批（{} 项）研判失败，已跳过：{}",
            index + 1,
            chunk.len(),
            error
          ));
        }
      }
    }
  }

  let verdicts: Vec<AiVerdict> = candidates
    .iter()
    .filter_map(|candidate| by_id.remove(&candidate.id))
    .collect();

  if verdicts.is_empty() {
    return if warnings.is_empty() {
      Err("AI 返回内容中没有可用的研判结果。".into())
    } else {
      Err(format!(
        "AI 返回内容中没有可用的研判结果。{}",
        warnings.join(" ")
      ))
    };
  }

  Ok(LlmAnalyzeResult {
    verdicts,
    warnings,
    skipped,
  })
}

fn collect_models(value: &Value, models: &mut Vec<String>, seen: &mut HashSet<String>) {
  match value {
    Value::String(text) => {
      let text = text.trim();
      if !text.is_empty() && seen.insert(text.to_string()) {
        models.push(text.to_string());
      }
    }
    Value::Array(items) => {
      for item in items {
        collect_models(item, models, seen);
      }
    }
    Value::Object(map) => {
      if let Some(id) = map
        .get("id")
        .or_else(|| map.get("name"))
        .or_else(|| map.get("model"))
        .and_then(Value::as_str)
      {
        let id = id.trim();
        if !id.is_empty() && seen.insert(id.to_string()) {
          models.push(id.to_string());
        }
      }

      for key in ["data", "models", "result", "results"] {
        if let Some(child) = map.get(key) {
          collect_models(child, models, seen);
        }
      }
    }
    _ => {}
  }
}

fn parse_models(value: &Value) -> Vec<String> {
  let mut models = Vec::new();
  let mut seen = HashSet::new();
  collect_models(value, &mut models, &mut seen);
  models
}

pub async fn fetch_models(config: &LlmConfig) -> Result<Vec<String>, String> {
  let protocol = protocol_name(config)?;
  let url = models_url(config)?;
  let client = build_client(config, Duration::from_secs(30))?;
  let response = request_headers(client.get(&url), config, protocol)
    .send()
    .await
    .map_err(|error| format!("无法连接 LLM 接口：{error}"))?;

  if !response.status().is_success() {
    return Err(response_error(response).await);
  }

  let value: Value = response
    .json()
    .await
    .map_err(|error| format!("模型列表返回的不是有效 JSON：{error}"))?;
  let models: Vec<String> = parse_models(&value)
    .into_iter()
    .map(|model| {
      if protocol == PROTOCOL_GEMINI {
        model.strip_prefix("models/").unwrap_or(&model).to_string()
      } else {
        model
      }
    })
    .collect();

  if models.is_empty() {
    return Err("LLM 接口没有返回可用模型列表。".into());
  }

  Ok(models)
}

pub async fn test_connection(config: &LlmConfig) -> Result<String, String> {
  if config.model.trim().is_empty() {
    return Err("请先填写模型名称。".into());
  }

  let url = chat_url(config)?;
  let client = build_client(config, Duration::from_secs(30))?;
  let content = request_completion(
    &client,
    &url,
    config,
    vec![json!({ "role": "user", "content": "只回复 OK" })],
    8,
    false,
    false,
  )
  .await?;

  Ok(format!(
    "连接成功：{}",
    content.chars().take(80).collect::<String>()
  ))
}

#[cfg(test)]
mod tests {
  use super::*;
  use std::io::{Read, Write};
  use std::net::{TcpListener, TcpStream};
  use std::thread;

  fn candidate(id: &str) -> AiCandidate {
    AiCandidate {
      id: id.into(),
      name: "file.exe".into(),
      path: r"C:\Users\Example\Downloads\file.exe".into(),
      kind: "file".into(),
      source: "安装包".into(),
      risk: None,
      size_bytes: 1024,
      file_count: 1,
      modified_at: 0,
      age_days: 40,
      extension: Some("exe".into()),
    }
  }

  #[test]
  fn endpoint_is_normalized() {
    let openai_config = |endpoint: &str| LlmConfig {
      protocol: "openai".into(),
      endpoint: endpoint.into(),
      model: "mock-model".into(),
      api_key: "test-key".into(),
      proxy: None,
    };
    let ollama_config = |endpoint: &str| LlmConfig {
      protocol: "ollama".into(),
      endpoint: endpoint.into(),
      model: "qwen2.5:7b".into(),
      api_key: String::new(),
      proxy: None,
    };
    let responses_config = |endpoint: &str| LlmConfig {
      protocol: "openai-responses".into(),
      endpoint: endpoint.into(),
      model: "gpt-4.1-mini".into(),
      api_key: "test-key".into(),
      proxy: None,
    };
    let anthropic_config = |endpoint: &str| LlmConfig {
      protocol: "anthropic".into(),
      endpoint: endpoint.into(),
      model: "claude-opus-4-8".into(),
      api_key: "test-key".into(),
      proxy: None,
    };
    let gemini_config = |endpoint: &str| LlmConfig {
      protocol: "gemini".into(),
      endpoint: endpoint.into(),
      model: "gemini-2.5-flash".into(),
      api_key: "test-key".into(),
      proxy: None,
    };

    assert_eq!(
      chat_url(&openai_config("https://api.deepseek.com/v1/")).unwrap(),
      "https://api.deepseek.com/v1/chat/completions"
    );
    assert_eq!(
      chat_url(&openai_config("https://example.com/v1/chat/completions")).unwrap(),
      "https://example.com/v1/chat/completions"
    );
    assert_eq!(
      models_url(&openai_config(
        "https://api.deepseek.com/v1/chat/completions"
      ))
      .unwrap(),
      "https://api.deepseek.com/v1/models"
    );
    assert_eq!(
      models_url(&openai_config("https://api.deepseek.com/v1/models")).unwrap(),
      "https://api.deepseek.com/v1/models"
    );
    assert_eq!(
      chat_url(&ollama_config("http://localhost:11434")).unwrap(),
      "http://localhost:11434/api/chat"
    );
    assert_eq!(
      models_url(&ollama_config("http://localhost:11434/api")).unwrap(),
      "http://localhost:11434/api/tags"
    );
    assert_eq!(
      chat_url(&ollama_config("http://localhost:11434/v1")).unwrap(),
      "http://localhost:11434/api/chat"
    );
    assert_eq!(
      chat_url(&responses_config("https://api.openai.com/v1")).unwrap(),
      "https://api.openai.com/v1/responses"
    );
    assert_eq!(
      models_url(&responses_config("https://api.openai.com/v1/responses")).unwrap(),
      "https://api.openai.com/v1/models"
    );
    assert_eq!(
      chat_url(&anthropic_config("https://api.anthropic.com")).unwrap(),
      "https://api.anthropic.com/v1/messages"
    );
    assert_eq!(
      chat_url(&anthropic_config("https://api.anthropic.com/v1")).unwrap(),
      "https://api.anthropic.com/v1/messages"
    );
    assert_eq!(
      models_url(&anthropic_config("https://api.anthropic.com/v1/models")).unwrap(),
      "https://api.anthropic.com/v1/models"
    );
    assert_eq!(
      chat_url(&gemini_config("https://generativelanguage.googleapis.com")).unwrap(),
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent"
    );
    assert_eq!(
      chat_url(&gemini_config(
        "https://generativelanguage.googleapis.com/v1beta"
      ))
      .unwrap(),
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent"
    );
    assert_eq!(
      models_url(&gemini_config("https://generativelanguage.googleapis.com")).unwrap(),
      "https://generativelanguage.googleapis.com/v1beta/models"
    );
    let prefixed_gemini = LlmConfig {
      model: "models/gemini-2.5-flash".into(),
      ..gemini_config("https://generativelanguage.googleapis.com/v1beta")
    };
    assert_eq!(
      chat_url(&prefixed_gemini).unwrap(),
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent"
    );
    assert!(chat_url(&openai_config("ftp://example.com")).is_err());
  }


  #[test]
  fn parses_fenced_json_and_filters_unknown_ids() {
    let candidates = vec![candidate("cand-1"), candidate("cand-2")];
    let content = r#"```json
    {"results":[
      {"id":"cand-1","verdict":"delete","confidence":0.8,"reason":"旧安装包","risk":"medium"},
      {"id":"cand-x","verdict":"delete","confidence":0.9,"reason":"未知","risk":"low"},
      {"id":"cand-2","verdict":"maybe","confidence":120,"reason":"拿不准","risk":"unknown"}
    ]}
    ```"#;

    let verdicts = parse_verdicts(content, &candidates).unwrap();

    assert_eq!(verdicts.len(), 2);
    assert_eq!(verdicts[0].verdict, "delete");
    assert_eq!(verdicts[1].verdict, "review");
    assert_eq!(verdicts[1].confidence, 1.0);
    assert_eq!(verdicts[1].risk, "medium");
  }

  #[test]
  fn parsers_handle_plain_arrays() {
    let candidates = vec![candidate("cand-1")];
    let content =
      r#"[{"id":"cand-1","verdict":"keep","confidence":0.95,"reason":"个人文件","risk":"high"}]"#;
    let verdicts = parse_verdicts(content, &candidates).unwrap();
    assert_eq!(verdicts[0].verdict, "keep");
  }

  #[test]
  fn parser_handles_chatter_variant_fields_and_nested_braces() {
    let candidates = vec![candidate("cand-1"), candidate("cand-2")];
    let content = r#"Here is my answer:
```json
{
  "results": [
    {
      "candidate_id": "cand-1",
      "verdict": "建议清理",
      "confidence": "80%",
      "reason": "缓存 {可以删除}",
      "risk": "中风险"
    }
  ]
}
```
This note is not JSON: {}"#;

    let verdicts = parse_verdicts(content, &candidates).unwrap();
    assert_eq!(verdicts.len(), 1);
    assert_eq!(verdicts[0].id, "cand-1");
    assert_eq!(verdicts[0].verdict, "delete");
    assert_eq!(verdicts[0].confidence, 0.8);
    assert_eq!(verdicts[0].risk, "medium");
    assert!(verdicts[0].reason.contains("缓存"));
  }

  #[test]
  fn parser_handles_map_and_chinese_verdicts() {
    let candidates = vec![candidate("cand-1")];
    let content =
      r#"{"cand-1":{"verdict":"保留","confidence":0.9,"reason":"个人文件","risk":"high"}}"#;
    let verdicts = parse_verdicts(content, &candidates).unwrap();
    assert_eq!(verdicts[0].verdict, "keep");
    assert_eq!(verdicts[0].confidence, 0.9);
    assert_eq!(verdicts[0].risk, "high");
  }

  #[test]
  fn model_list_parser_supports_common_provider_shapes() {
    let openai = json!({
      "object": "list",
      "data": [{ "id": "model-a" }, { "id": "model-b" }]
    });
    assert_eq!(parse_models(&openai), vec!["model-a", "model-b"]);

    let ollama = json!({
      "models": [{ "name": "qwen2.5:7b" }, { "name": "llama3" }]
    });
    assert_eq!(parse_models(&ollama), vec!["qwen2.5:7b", "llama3"]);

    let strings = json!(["model-a", "model-b", "model-a"]);
    assert_eq!(parse_models(&strings), vec!["model-a", "model-b"]);
  }

  #[test]
  fn sanitized_path_hides_username_when_profile_is_known() {
    let profile = env_path("USERPROFILE").unwrap();
    let path = profile.join("Downloads").join("file.exe");
    let sanitized = sanitize_path(&path.to_string_lossy());
    assert!(sanitized.starts_with("%USERPROFILE%"));
  }

  #[tokio::test]
  async fn analyzes_against_openai_compatible_endpoint() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();

    let server = thread::spawn(move || {
      let (mut stream, _) = listener.accept().unwrap();
      let mut request = Vec::new();
      let mut buffer = [0u8; 2048];

      loop {
        let read = stream.read(&mut buffer).unwrap();
        if read == 0 {
          break;
        }
        request.extend_from_slice(&buffer[..read]);

        if let Some(header_end) = request.windows(4).position(|window| window == b"\r\n\r\n") {
          let headers = String::from_utf8_lossy(&request[..header_end]).to_lowercase();
          let content_length = headers
            .lines()
            .find_map(|line| line.strip_prefix("content-length:"))
            .and_then(|value| value.trim().parse::<usize>().ok())
            .unwrap_or(0);

          if request.len() >= header_end + 4 + content_length {
            break;
          }
        }
      }

      let request_text = String::from_utf8_lossy(&request);
      assert!(request_text.starts_with("POST /v1/chat/completions "));

      let content = json!({
        "results": [{
          "id": "cand-1",
          "verdict": "delete",
          "confidence": 0.8,
          "reason": "旧安装包",
          "risk": "medium"
        }]
      })
      .to_string();
      let body = json!({
        "choices": [{ "message": { "content": content } }]
      })
      .to_string();
      let response = format!(
        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        body.len(),
        body
      );

      stream.write_all(response.as_bytes()).unwrap();
    });

    let config = LlmConfig {
      protocol: "openai".into(),
      endpoint: format!("http://{address}/v1"),
      model: "mock-model".into(),
      api_key: "test-key".into(),
      proxy: None,
    };
    let candidates = vec![candidate("cand-1")];

    let verdicts = analyze(&config, &candidates).await.unwrap().verdicts;
    server.join().unwrap();

    assert_eq!(verdicts.len(), 1);
    assert_eq!(verdicts[0].verdict, "delete");
    assert_eq!(verdicts[0].reason, "旧安装包");
  }

  fn read_request(stream: &mut TcpStream) -> String {
    let mut request = Vec::new();
    let mut buffer = [0u8; 2048];

    loop {
      let read = stream.read(&mut buffer).unwrap();
      if read == 0 {
        break;
      }
      request.extend_from_slice(&buffer[..read]);

      if let Some(header_end) = request.windows(4).position(|window| window == b"\r\n\r\n") {
        let headers = String::from_utf8_lossy(&request[..header_end]).to_lowercase();
        let content_length = headers
          .lines()
          .find_map(|line| line.strip_prefix("content-length:"))
          .and_then(|value| value.trim().parse::<usize>().ok())
          .unwrap_or(0);

        if request.len() >= header_end + 4 + content_length {
          break;
        }
      }
    }

    String::from_utf8_lossy(&request).to_string()
  }

  fn write_response(stream: &mut TcpStream, body: &str) {
    let response = format!(
      "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
      body.len(),
      body
    );
    stream.write_all(response.as_bytes()).unwrap();
  }

  fn chat_response(content: &str) -> String {
    json!({ "choices": [{ "message": { "content": content } }] }).to_string()
  }

  #[tokio::test]
  async fn fetches_model_list_from_models_endpoint() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    let server = thread::spawn(move || {
      let (mut stream, _) = listener.accept().unwrap();
      let request = read_request(&mut stream);
      assert!(request.starts_with("GET /v1/models "));
      assert!(request
        .to_lowercase()
        .contains("authorization: bearer test-key"));
      write_response(
        &mut stream,
        &json!({
          "data": [{ "id": "model-a" }, { "id": "model-b" }]
        })
        .to_string(),
      );
    });

    let config = LlmConfig {
      protocol: "openai".into(),
      endpoint: format!("http://{address}/v1"),
      model: "ignored-for-listing".into(),
      api_key: "test-key".into(),
      proxy: None,
    };
    let models = fetch_models(&config).await.unwrap();
    server.join().unwrap();
    assert_eq!(models, vec!["model-a", "model-b"]);
  }

  #[tokio::test]
  async fn retries_once_when_the_first_answer_is_not_json() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    let valid = json!({
      "results": [{
        "id": "cand-1",
        "verdict": "delete",
        "confidence": 0.8,
        "reason": "旧安装包",
        "risk": "medium"
      }]
    })
    .to_string();
    let server = thread::spawn(move || {
      let (mut stream, _) = listener.accept().unwrap();
      let _first = read_request(&mut stream);
      write_response(&mut stream, &chat_response("这不是 JSON"));

      let (mut stream, _) = listener.accept().unwrap();
      let second = read_request(&mut stream);
      assert!(second.contains("上一次输出无法解析"));
      write_response(&mut stream, &chat_response(&valid));
    });

    let config = LlmConfig {
      protocol: "openai".into(),
      endpoint: format!("http://{address}/v1"),
      model: "mock-model".into(),
      api_key: "test-key".into(),
      proxy: None,
    };
    let verdicts = analyze(&config, &[candidate("cand-1")]).await.unwrap().verdicts;
    server.join().unwrap();
    assert_eq!(verdicts.len(), 1);
    assert_eq!(verdicts[0].verdict, "delete");
  }

  #[tokio::test]
  async fn splits_large_candidate_sets_into_multiple_requests() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    let content = json!({
      "results": (1..=9)
        .map(|index| json!({
          "id": format!("cand-{index}"),
          "verdict": "review",
          "confidence": 0.5,
          "reason": "测试",
          "risk": "medium"
        }))
        .collect::<Vec<_>>()
    })
    .to_string();
    let server = thread::spawn(move || {
      for _ in 0..2 {
        let (mut stream, _) = listener.accept().unwrap();
        let request = read_request(&mut stream);
        assert!(request.starts_with("POST /v1/chat/completions "));
        write_response(&mut stream, &chat_response(&content));
      }
    });

    let config = LlmConfig {
      protocol: "openai".into(),
      endpoint: format!("http://{address}/v1"),
      model: "mock-model".into(),
      api_key: "test-key".into(),
      proxy: None,
    };
    let candidates: Vec<_> = (1..=9)
      .map(|index| candidate(&format!("cand-{index}")))
      .collect();
    let verdicts = analyze(&config, &candidates).await.unwrap().verdicts;
    server.join().unwrap();
    assert_eq!(verdicts.len(), 9);
  }

  #[tokio::test]
  async fn fetches_ollama_native_model_list() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    let server = thread::spawn(move || {
      let (mut stream, _) = listener.accept().unwrap();
      let request = read_request(&mut stream);
      assert!(request.starts_with("GET /api/tags "));
      write_response(
        &mut stream,
        &json!({
          "models": [{ "name": "qwen2.5:7b" }, { "name": "llama3.1" }]
        })
        .to_string(),
      );
    });

    let config = LlmConfig {
      protocol: "ollama".into(),
      endpoint: format!("http://{address}"),
      model: "qwen2.5:7b".into(),
      api_key: String::new(),
      proxy: None,
    };
    let models = fetch_models(&config).await.unwrap();
    server.join().unwrap();
    assert_eq!(models, vec!["qwen2.5:7b", "llama3.1"]);
  }

  #[tokio::test]
  async fn analyzes_against_ollama_native_endpoint() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    let content = json!({
      "results": [{
        "id": "cand-1",
        "verdict": "delete",
        "confidence": 0.8,
        "reason": "旧安装包",
        "risk": "medium"
      }]
    })
    .to_string();
    let server = thread::spawn(move || {
      let (mut stream, _) = listener.accept().unwrap();
      let request = read_request(&mut stream);
      assert!(request.starts_with("POST /api/chat "));
      assert!(request.contains("\"format\":\"json\""));
      assert!(request.contains("\"stream\":false"));
      write_response(
        &mut stream,
        &json!({ "message": { "content": content } }).to_string(),
      );
    });

    let config = LlmConfig {
      protocol: "ollama".into(),
      endpoint: format!("http://{address}"),
      model: "qwen2.5:7b".into(),
      api_key: String::new(),
      proxy: None,
    };
    let verdicts = analyze(&config, &[candidate("cand-1")]).await.unwrap().verdicts;
    server.join().unwrap();
    assert_eq!(verdicts.len(), 1);
    assert_eq!(verdicts[0].verdict, "delete");
  }

  #[tokio::test]
  async fn analyzes_against_openai_responses_endpoint() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    let content = json!({
      "results": [{
        "id": "cand-1",
        "verdict": "delete",
        "confidence": 0.8,
        "reason": "旧安装包",
        "risk": "medium"
      }]
    })
    .to_string();
    let server = thread::spawn(move || {
      let (mut stream, _) = listener.accept().unwrap();
      let request = read_request(&mut stream);
      assert!(request.starts_with("POST /v1/responses "));
      let lower = request.to_lowercase();
      assert!(lower.contains("authorization: bearer test-key"));
      let body = request.split("\r\n\r\n").nth(1).unwrap_or("");
      assert!(body.contains("\"instructions\""));
      assert!(body.contains("\"input\""));
      assert!(body.contains("\"max_output_tokens\":4096"));
      write_response(
        &mut stream,
        &json!({
          "output": [
            {
              "type": "reasoning",
              "content": [{ "type": "output_text", "text": "ignore" }]
            },
            {
              "type": "message",
              "content": [{ "type": "output_text", "text": content }]
            }
          ]
        })
        .to_string(),
      );
    });

    let config = LlmConfig {
      protocol: "openai-responses".into(),
      endpoint: format!("http://{address}/v1"),
      model: "gpt-4.1-mini".into(),
      api_key: "test-key".into(),
      proxy: None,
    };
    let verdicts = analyze(&config, &[candidate("cand-1")]).await.unwrap().verdicts;
    server.join().unwrap();
    assert_eq!(verdicts.len(), 1);
    assert_eq!(verdicts[0].verdict, "delete");
  }

  #[tokio::test]
  async fn analyzes_against_anthropic_messages_endpoint() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    let content = json!({
      "results": [{
        "id": "cand-1",
        "verdict": "keep",
        "confidence": 0.9,
        "reason": "个人文件",
        "risk": "high"
      }]
    })
    .to_string();
    let server = thread::spawn(move || {
      let (mut stream, _) = listener.accept().unwrap();
      let request = read_request(&mut stream);
      assert!(request.starts_with("POST /v1/messages "));
      let lower = request.to_lowercase();
      assert!(lower.contains("x-api-key: test-key"));
      assert!(lower.contains("anthropic-version: 2023-06-01"));
      assert!(!lower.contains("authorization: bearer"));
      let body = request.split("\r\n\r\n").nth(1).unwrap_or("");
      assert!(body.contains("\"max_tokens\":4096"));
      assert!(body.contains("\"system\""));
      assert!(body.contains("\"messages\""));
      write_response(
        &mut stream,
        &json!({
          "content": [
            { "type": "thinking", "thinking": "ignore" },
            { "type": "text", "text": content }
          ]
        })
        .to_string(),
      );
    });

    let config = LlmConfig {
      protocol: "anthropic".into(),
      endpoint: format!("http://{address}"),
      model: "claude-opus-4-8".into(),
      api_key: "test-key".into(),
      proxy: None,
    };
    let verdicts = analyze(&config, &[candidate("cand-1")]).await.unwrap().verdicts;
    server.join().unwrap();
    assert_eq!(verdicts.len(), 1);
    assert_eq!(verdicts[0].verdict, "keep");
  }

  #[tokio::test]
  async fn analyzes_against_gemini_api_endpoint() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    let content = json!({
      "results": [{
        "id": "cand-1",
        "verdict": "review",
        "confidence": 0.6,
        "reason": "需要确认",
        "risk": "medium"
      }]
    })
    .to_string();
    let server = thread::spawn(move || {
      let (mut stream, _) = listener.accept().unwrap();
      let request = read_request(&mut stream);
      assert!(request.starts_with("POST /v1beta/models/gemini-2.5-flash:generateContent "));
      let lower = request.to_lowercase();
      assert!(lower.contains("x-goog-api-key: test-key"));
      let body = request.split("\r\n\r\n").nth(1).unwrap_or("");
      assert!(body.contains("\"systemInstruction\""));
      assert!(body.contains("\"generationConfig\""));
      assert!(body.contains("\"responseMimeType\":\"application/json\""));
      assert!(body.contains("\"role\":\"user\""));
      write_response(
        &mut stream,
        &json!({
          "candidates": [{
            "content": {
              "parts": [
                { "text": "ignore", "thought": true },
                { "text": content }
              ]
            }
          }]
        })
        .to_string(),
      );
    });

    let config = LlmConfig {
      protocol: "gemini".into(),
      endpoint: format!("http://{address}"),
      model: "gemini-2.5-flash".into(),
      api_key: "test-key".into(),
      proxy: None,
    };
    let verdicts = analyze(&config, &[candidate("cand-1")]).await.unwrap().verdicts;
    server.join().unwrap();
    assert_eq!(verdicts.len(), 1);
    assert_eq!(verdicts[0].verdict, "review");
  }

  #[tokio::test]
  async fn fetches_anthropic_model_list() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    let server = thread::spawn(move || {
      let (mut stream, _) = listener.accept().unwrap();
      let request = read_request(&mut stream);
      assert!(request.starts_with("GET /v1/models "));
      let lower = request.to_lowercase();
      assert!(lower.contains("x-api-key: test-key"));
      assert!(lower.contains("anthropic-version: 2023-06-01"));
      write_response(
        &mut stream,
        &json!({
          "data": [{ "id": "claude-a" }, { "id": "claude-b" }]
        })
        .to_string(),
      );
    });

    let config = LlmConfig {
      protocol: "anthropic".into(),
      endpoint: format!("http://{address}"),
      model: "claude-opus-4-8".into(),
      api_key: "test-key".into(),
      proxy: None,
    };
    let models = fetch_models(&config).await.unwrap();
    server.join().unwrap();
    assert_eq!(models, vec!["claude-a", "claude-b"]);
  }

  #[tokio::test]
  async fn fetches_gemini_model_list_without_model_prefix() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    let server = thread::spawn(move || {
      let (mut stream, _) = listener.accept().unwrap();
      let request = read_request(&mut stream);
      assert!(request.starts_with("GET /v1beta/models "));
      let lower = request.to_lowercase();
      assert!(lower.contains("x-goog-api-key: test-key"));
      write_response(
        &mut stream,
        &json!({
          "models": [
            { "name": "models/gemini-2.5-flash" },
            { "name": "models/gemini-2.5-pro" }
          ]
        })
        .to_string(),
      );
    });

    let config = LlmConfig {
      protocol: "gemini".into(),
      endpoint: format!("http://{address}/v1beta"),
      model: "gemini-2.5-flash".into(),
      api_key: "test-key".into(),
      proxy: None,
    };
    let models = fetch_models(&config).await.unwrap();
    server.join().unwrap();
    assert_eq!(models, vec!["gemini-2.5-flash", "gemini-2.5-pro"]);
  }
}
