import { theme as antdTheme, type ThemeConfig } from 'antd';

const FONT_FAMILY =
  '"Microsoft YaHei UI", "Microsoft YaHei", "PingFang SC", "Noto Sans SC", sans-serif';

export function buildThemeConfig(
  mode: 'light' | 'dark',
  algorithm: typeof antdTheme.darkAlgorithm | typeof antdTheme.defaultAlgorithm,
): ThemeConfig {
  const dark = mode === 'dark';

  return {
    algorithm,
    token: {
      colorPrimary: '#15936a',
      colorInfo: '#15936a',
      colorSuccess: dark ? '#65d9aa' : '#168a5d',
      colorWarning: dark ? '#e8b45f' : '#ad6a13',
      colorError: dark ? '#ff8585' : '#c43d34',
      colorBgBase: dark ? '#0a1310' : '#f3f4ef',
      colorBgLayout: dark ? '#0a1310' : '#f1f3ee',
      colorBgContainer: dark ? '#111c18' : '#ffffff',
      colorBgElevated: dark ? '#16231e' : '#ffffff',
      colorText: dark ? '#e7f0eb' : '#15231d',
      colorTextSecondary: dark ? '#9bb0a6' : '#5c6f66',
      colorTextTertiary: dark ? '#7e958a' : '#82928a',
      colorBorder: dark ? '#263a32' : '#d5ded8',
      colorBorderSecondary: dark ? 'rgba(190, 225, 210, 0.10)' : '#e7ede8',
      colorSplit: dark ? 'rgba(190, 225, 210, 0.08)' : '#e9efea',
      fontFamily: FONT_FAMILY,
      fontSize: 15,
      fontSizeSM: 14,
      fontSizeLG: 17,
      fontSizeXL: 20,
      fontSizeHeading1: 32,
      fontSizeHeading2: 26,
      fontSizeHeading3: 21,
      fontSizeHeading4: 18,
      fontSizeHeading5: 16,
      fontSizeIcon: 15,
      fontWeightStrong: 700,
      lineHeight: 1.55,
      borderRadius: 12,
      borderRadiusLG: 18,
      controlHeight: 44,
      controlHeightSM: 34,
      controlHeightLG: 50,
      wireframe: false,
    },
    components: {
      Button: {
        borderRadius: 10,
        fontWeight: 600,
        primaryShadow: '0 10px 22px rgba(21, 147, 106, 0.22)',
      },
      Input: {
        borderRadius: 10,
        activeShadow: '0 0 0 3px rgba(21, 147, 106, 0.16)',
      },
      Segmented: {
        borderRadius: 10,
        trackBg: dark ? 'rgba(255, 255, 255, 0.05)' : '#eef2ed',
        itemSelectedBg: dark ? '#1d3129' : '#ffffff',
        itemSelectedColor: dark ? '#dff9ed' : '#0d5e43',
      },
      Modal: {
        borderRadiusLG: 20,
        contentBg: dark ? '#111c18' : '#ffffff',
        headerBg: dark ? '#111c18' : '#ffffff',
      },
      Checkbox: {
        borderRadiusSM: 4,
      },
      Tooltip: {
        colorBgSpotlight: '#0b1511',
      },
      Switch: {
        colorPrimary: '#15936a',
        colorPrimaryHover: '#20a679',
      },
    },
  };
}
