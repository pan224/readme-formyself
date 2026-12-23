import { tr } from './i18n'

/** Colours for text. They are written into the document, so they have to be readable on white paper as well as at night. */
export const textColors = (): { value: string; label: string }[] => [
  { value: '#d0402b', label: tr('朱砂', 'Cinnabar') },
  { value: '#b8620e', label: tr('赭石', 'Ochre') },
  { value: '#8f7400', label: tr('藤黄', 'Gamboge') },
  { value: '#2f8a4c', label: tr('石绿', 'Malachite') },
  { value: '#17868c', label: tr('青碧', 'Teal') },
  { value: '#3a76d2', label: tr('石青', 'Azurite') },
  { value: '#8d5fd0', label: tr('藤紫', 'Wisteria') },
  { value: '#7b7f86', label: tr('烟灰', 'Smoke') }
]
/** Widths offered for pictures, in percent of the text; 0 is the picture's own size. */
export const IMAGE_WIDTHS = [25, 33, 50, 67, 80, 100]
