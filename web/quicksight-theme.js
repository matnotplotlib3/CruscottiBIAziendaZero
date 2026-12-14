// Palette del portale e override del tema QuickSight incorporato.
export const biPalette = Object.freeze({
  deepTwilight: '#203888',
  brightTealBlue: '#518DDD',
  turquoiseSurf: '#397F9D',
  frostedBlue: '#A7D3E4',
  lightCyan: '#EDF5FA',
  amber: '#F5D7A3',
  coral: '#E19C66',
  violet: '#8F76A5'
});

// Colori qualitativi: nove tinte distinte per le nove ULSS, senza affidarsi
// alla sola variazione di luminosità di un unico blu.
export const ulssColors = Object.freeze([
  '#203888', '#518DDD', '#397F9D', '#E19C66', '#B86D50',
  '#6D79B7', '#729FBF', '#AF8D65', '#8F76A5'
]);

export const quicksightTheme = {
  DataColorPalette: {
    Colors: [...ulssColors],
    EmptyFillColor: '#EAF2F9',
    MinMaxGradient: [biPalette.frostedBlue, biPalette.deepTwilight]
  },
  UIColorPalette: {
    PrimaryForeground: biPalette.deepTwilight,
    PrimaryBackground: '#FFFFFF',
    SecondaryForeground: '#566988',
    SecondaryBackground: '#F7F9FD',
    Accent: biPalette.deepTwilight,
    AccentForeground: '#FFFFFF',
    Danger: '#A95435',
    DangerForeground: '#FFFFFF',
    Warning: biPalette.amber,
    WarningForeground: biPalette.deepTwilight,
    Success: biPalette.deepTwilight,
    SuccessForeground: '#FFFFFF'
  },
  Sheet: {
    Background: { Color: '#F7F9FD' },
    Tile: {
      BackgroundColor: '#FFFFFFFF',
      Border: { Show: true, Color: '#DCE5F1FF', Width: '1px' },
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
      FontConfiguration: { FontColor: '#566988', FontFamily: 'sans-serif', FontSize: { Absolute: '12px' } },
      TextAlignment: 'LEFT'
    },
    ControlTitleFontConfiguration: {
      FontConfiguration: { FontColor: biPalette.deepTwilight, FontFamily: 'sans-serif', FontSize: { Absolute: '13px' }, FontWeight: { Name: 'BOLD' } },
      TextAlignment: 'LEFT'
    },
    AxisLabelFontConfiguration: { FontColor: '#566988', FontFamily: 'sans-serif', FontSize: { Absolute: '12px' } },
    DataLabelFontConfiguration: { FontColor: biPalette.deepTwilight, FontFamily: 'sans-serif', FontSize: { Absolute: '12px' } }
  }
};
