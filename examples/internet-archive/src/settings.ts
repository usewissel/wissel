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
  tags: {
    type: 'toggle',
    label: {
      en: 'Write tags and a cover into MP3 and M4A files',
      ru: 'Записывать теги и обложку в файлы MP3 и M4A',
    },
    description: {
      en: 'From the metadata of the item and of each file; the cover is an image the uploader gave',
      ru: 'Из метаданных элемента и файла; обложка — картинка, которую дал загрузивший',
    },
    default: true,
  },
});
