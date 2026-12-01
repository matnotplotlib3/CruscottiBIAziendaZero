// Shared visual identity for the portal and the persisted QuickSight theme.
export const biPalette = Object.freeze({
  deepTwilight: '#03045E',
  brightTealBlue: '#0077B6',
  turquoiseSurf: '#00B4D8',
  frostedBlue: '#90E0EF',
  lightCyan: '#CAF0F8'
});

export const quicksightTheme = {
  DataColorPalette: {
    // Nine saturated colors keep the nine ULSS map pins distinct on a pale basemap.
    // The last two preserve the lighter source colors for larger filled areas.
    Colors: [biPalette.deepTwilight, biPalette.brightTealBlue, biPalette.turquoiseSurf,
      '#5E60CE', '#023E8A', '#006D8F', '#4361A1', '#0096C7', '#7B78CF',
      biPalette.frostedBlue, biPalette.lightCyan],
    EmptyFillColor: '#E6F3F9',
    MinMaxGradient: [biPalette.lightCyan, biPalette.deepTwilight]
  },
  UIColorPalette: {
    PrimaryForeground: biPalette.deepTwilight,
    PrimaryBackground: '#FFFFFF',
    SecondaryForeground: '#39577A',
    SecondaryBackground: '#F3FAFD',
    Accent: biPalette.brightTealBlue,
    AccentForeground: '#FFFFFF',
    Danger: biPalette.deepTwilight,
    DangerForeground: '#FFFFFF',
    Warning: '#5E60CE',
    WarningForeground: '#FFFFFF',
    Success: biPalette.brightTealBlue,
    SuccessForeground: '#FFFFFF'
  },
  Sheet: {
    Background: { Color: '#F5FBFE' },
    Tile: {
      BackgroundColor: '#FFFFFFFF',
      Border: { Show: true, Color: '#CDEAF2FF', Width: '1px' },
      BorderRadius: '8px',
      Padding: '16px'
    },
    TileLayout: { Gutter: { Show: true }, Margin: { Show: true } }
  },
  Typography: {
    FontFamilies: [{ FontFamily: 'sans-serif' }],
    VisualTitleFontConfiguration: {
      FontConfiguration: { FontColor: biPalette.deepTwilight, FontFamily: 'sans-serif', FontSize: { Absolute: '16px' }, FontWeight: { Name: 'BOLD' } },
      TextAlignment: 'LEFT'
    },
    VisualSubtitleFontConfiguration: {
      FontConfiguration: { FontColor: '#526B88', FontFamily: 'sans-serif', FontSize: { Absolute: '12px' } },
      TextAlignment: 'LEFT'
    },
    ControlTitleFontConfiguration: {
      FontConfiguration: { FontColor: biPalette.brightTealBlue, FontFamily: 'sans-serif', FontSize: { Absolute: '13px' }, FontWeight: { Name: 'BOLD' } },
      TextAlignment: 'LEFT'
    },
    AxisLabelFontConfiguration: { FontColor: '#526B88', FontFamily: 'sans-serif', FontSize: { Absolute: '12px' } },
    DataLabelFontConfiguration: { FontColor: biPalette.deepTwilight, FontFamily: 'sans-serif', FontSize: { Absolute: '12px' } }
  }
};
