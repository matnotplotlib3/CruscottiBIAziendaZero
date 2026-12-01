// Shared visual identity for the portal and the persisted QuickSight theme.
export const biPalette = Object.freeze({
  balticBlue: '#05668D',
  teal: '#028090',
  verdigris: '#00A896',
  mintLeaf: '#02C39A',
  cream: '#F0F3BD'
});

export const quicksightTheme = {
  DataColorPalette: {
    // QuickSight needs at least eight chart colors; the last four are tonal variants.
    Colors: [biPalette.balticBlue, biPalette.verdigris, biPalette.teal,
      biPalette.mintLeaf, '#3B8FA4', '#62B7AB', '#0C5B74', '#7EAFA0'],
    EmptyFillColor: '#E7EFDE',
    MinMaxGradient: [biPalette.cream, biPalette.balticBlue]
  },
  UIColorPalette: {
    PrimaryForeground: '#164653',
    PrimaryBackground: '#FFFFFF',
    SecondaryForeground: '#4A6F75',
    SecondaryBackground: '#F7F9EE',
    Accent: biPalette.teal,
    AccentForeground: '#FFFFFF',
    Danger: biPalette.balticBlue,
    DangerForeground: '#FFFFFF',
    Warning: biPalette.teal,
    WarningForeground: '#FFFFFF',
    Success: biPalette.verdigris,
    SuccessForeground: '#FFFFFF'
  },
  Sheet: {
    Background: { Color: '#F7F9F2' },
    Tile: {
      BackgroundColor: '#FFFFFFFF',
      Border: { Show: true, Color: '#D9E8E0FF', Width: '1px' },
      BorderRadius: '8px',
      Padding: '16px'
    },
    TileLayout: { Gutter: { Show: true }, Margin: { Show: true } }
  },
  Typography: {
    FontFamilies: [{ FontFamily: 'sans-serif' }],
    VisualTitleFontConfiguration: {
      FontConfiguration: { FontColor: biPalette.balticBlue, FontFamily: 'sans-serif', FontSize: { Absolute: '16px' }, FontWeight: { Name: 'BOLD' } },
      TextAlignment: 'LEFT'
    },
    VisualSubtitleFontConfiguration: {
      FontConfiguration: { FontColor: '#577A7B', FontFamily: 'sans-serif', FontSize: { Absolute: '12px' } },
      TextAlignment: 'LEFT'
    },
    ControlTitleFontConfiguration: {
      FontConfiguration: { FontColor: biPalette.teal, FontFamily: 'sans-serif', FontSize: { Absolute: '13px' }, FontWeight: { Name: 'BOLD' } },
      TextAlignment: 'LEFT'
    },
    AxisLabelFontConfiguration: { FontColor: '#577A7B', FontFamily: 'sans-serif', FontSize: { Absolute: '12px' } },
    DataLabelFontConfiguration: { FontColor: biPalette.balticBlue, FontFamily: 'sans-serif', FontSize: { Absolute: '12px' } }
  }
};
