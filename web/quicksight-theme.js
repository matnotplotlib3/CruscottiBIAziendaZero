// Shared by the embedded portal and the persisted QuickSight theme.
export const quicksightTheme = {
  DataColorPalette: {
    Colors: ['#257DE0', '#13A99A', '#7469B3', '#DE9B3D', '#527F9A', '#86A96B', '#C65663', '#B35F89'],
    EmptyFillColor: '#E7EEF0',
    MinMaxGradient: ['#E4F5F2', '#0B2E38']
  },
  UIColorPalette: {
    PrimaryForeground: '#173544',
    PrimaryBackground: '#FFFFFF',
    SecondaryForeground: '#496978',
    SecondaryBackground: '#F2F5F7',
    Accent: '#087F80',
    AccentForeground: '#FFFFFF',
    Danger: '#C65663',
    DangerForeground: '#FFFFFF',
    Warning: '#AD722A',
    WarningForeground: '#FFFFFF',
    Success: '#15866C',
    SuccessForeground: '#FFFFFF'
  },
  Sheet: {
    Background: { Color: '#F2F5F7' },
    Tile: {
      BackgroundColor: '#FFFFFFFF',
      Border: { Show: true, Color: '#D9E5E8FF', Width: '1px' },
      BorderRadius: '8px',
      Padding: '14px'
    },
    TileLayout: { Gutter: { Show: true }, Margin: { Show: true } }
  },
  Typography: {
    FontFamilies: [{ FontFamily: 'sans-serif' }],
    VisualTitleFontConfiguration: {
      FontConfiguration: { FontColor: '#173544', FontFamily: 'sans-serif', FontSize: { Absolute: '16px' }, FontWeight: { Name: 'BOLD' } },
      TextAlignment: 'LEFT'
    },
    VisualSubtitleFontConfiguration: {
      FontConfiguration: { FontColor: '#647D88', FontFamily: 'sans-serif', FontSize: { Absolute: '12px' } },
      TextAlignment: 'LEFT'
    },
    ControlTitleFontConfiguration: {
      FontConfiguration: { FontColor: '#315B69', FontFamily: 'sans-serif', FontSize: { Absolute: '13px' }, FontWeight: { Name: 'BOLD' } },
      TextAlignment: 'LEFT'
    },
    AxisLabelFontConfiguration: { FontColor: '#647D88', FontFamily: 'sans-serif', FontSize: { Absolute: '12px' } },
    DataLabelFontConfiguration: { FontColor: '#315B69', FontFamily: 'sans-serif', FontSize: { Absolute: '12px' } }
  }
};
