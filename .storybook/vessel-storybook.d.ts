// Resolved by the Vite alias in main.ts to $VESSEL_ROOT/.storybook; Vessel type-checks that file itself.
declare module '@vessel-storybook/preview' {
  const preview: import('@storybook/react').Preview;
  export default preview;
}
