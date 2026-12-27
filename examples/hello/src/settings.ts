import { defineSettings } from '@wissel/sdk';

/** Hello's settings, which the paths of its links follow, with their texts in English, its default language, and Russian. */
export const settings = defineSettings({
  waitSeconds: {
    type: 'number',
    label: { en: 'Seconds /wait works for', ru: 'Сколько секунд работает /wait' },
    min: 1,
    max: 30,
    integer: true,
    default: 5,
  },
  method: {
    type: 'choice',
    label: { en: 'Method of the request /http makes', ru: 'Метод запроса /http' },
    options: [
      { value: 'GET', label: 'GET' },
      { value: 'HEAD', label: { en: 'HEAD, without the body', ru: 'HEAD, без тела' } },
    ],
    default: 'GET',
  },
  folder: {
    type: 'text',
    label: { en: 'Folder /download saves into', ru: 'Папка, куда сохраняет /download' },
    default: 'Example',
  },
  writeJson: {
    type: 'toggle',
    label: { en: 'Write a JSON file beside the page', ru: 'Записывать JSON рядом со страницей' },
    description: {
      en: 'What /download saves together with the page of example.com',
      ru: 'Что /download сохраняет вместе со страницей example.com',
    },
    default: true,
  },
});
