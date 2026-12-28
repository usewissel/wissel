import { defineSettings } from '@wissel/sdk';

/** The plugin's settings, with their texts in English, its default language, and Russian. */
export const settings = defineSettings({
  itemFolder: {
    type: 'toggle',
    label: {
      en: 'Save the files of an item in a folder named after it',
      ru: 'Сохранять файлы элемента в папку с его названием',
    },
    default: true,
  },
  metadata: {
    type: 'toggle',
    label: {
      en: 'Write the metadata of an item beside its files',
      ru: 'Записывать метаданные элемента рядом с его файлами',
    },
    description: {
      en: 'A JSON file named after the identifier of the item',
      ru: 'Файл JSON с именем по идентификатору элемента',
    },
    default: true,
  },
});
