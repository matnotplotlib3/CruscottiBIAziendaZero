// Shared visual identity for the portal and the persisted QuickSight theme.
export const biPalette = Object.freeze({
  deepTwilight: '#123C4B',
  brightTealBlue: '#176B83',
  turquoiseSurf: '#259C92',
  frostedBlue: '#A8D9CC',
  lightCyan: '#E8F5F1',
  amber: '#C88C32',
  coral: '#C86B65',
  violet: '#806BA8'
});

// Colori qualitativi: nove tinte distinte per le nove ULSS, senza affidarsi
// alla sola variazione di luminosità di un unico blu.
export const ulssColors = Object.freeze([
  '#176B83', '#C86B65', '#298C69', '#806BA8', '#BE862C',
  '#3E78A4', '#B45D83', '#657E42', '#8A735C'
]);

export const quicksightTheme = {
  DataColorPalette: {
    Colors: [...ulssColors, biPalette.turquoiseSurf, biPalette.deepTwilight],
    EmptyFillColor: '#E7F1EF',
    MinMaxGradient: ['#C9E9DF', biPalette.brightTealBlue]
  },
  UIColorPalette: {
    PrimaryForeground: biPalette.deepTwilight,
    PrimaryBackground: '#FFFFFF',
    SecondaryForeground: '#4C6971',
    SecondaryBackground: '#F3F8F6',
    Accent: biPalette.turquoiseSurf,
    AccentForeground: '#FFFFFF',
    Danger: biPalette.coral,
    DangerForeground: '#FFFFFF',
    Warning: biPalette.amber,
    WarningForeground: '#FFFFFF',
    Success: '#298C69',
    SuccessForeground: '#FFFFFF'
  },
  Sheet: {
    Background: { Color: '#F4F8F6' },
    Tile: {
      BackgroundColor: '#FFFFFFFF',
      Border: { Show: true, Color: '#D5E6E0FF', Width: '1px' },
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
      FontConfiguration: { FontColor: '#4C6971', FontFamily: 'sans-serif', FontSize: { Absolute: '12px' } },
      TextAlignment: 'LEFT'
    },
    ControlTitleFontConfiguration: {
      FontConfiguration: { FontColor: biPalette.brightTealBlue, FontFamily: 'sans-serif', FontSize: { Absolute: '13px' }, FontWeight: { Name: 'BOLD' } },
      TextAlignment: 'LEFT'
    },
    AxisLabelFontConfiguration: { FontColor: '#4C6971', FontFamily: 'sans-serif', FontSize: { Absolute: '12px' } },
    DataLabelFontConfiguration: { FontColor: biPalette.deepTwilight, FontFamily: 'sans-serif', FontSize: { Absolute: '12px' } }
  }
};
