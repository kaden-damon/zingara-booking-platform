// One set of approved iOS colours for CSS, inline email styles and ExcelJS.
// Semantic roles and theme-specific neutral surfaces are in app/globals.css.
export const palette={
  yellow:'#FFD437',green:'#00FF66',red:'#FF0000',amber:'#FF9500',
  grey:'#B0B0B0',black:'#000000',white:'#FFFFFF'
} as const;

export const paletteProperties=Object.fromEntries(
  Object.entries(palette).map(([name,value])=>['--'+name,value])
);

export function workbookColour(name:keyof typeof palette){
  return 'FF'+palette[name].slice(1);
}
