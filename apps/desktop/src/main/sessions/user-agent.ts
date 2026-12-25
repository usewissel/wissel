/**
 * The User-Agent a plugin's session sends: `fallback`, the User-Agent Electron makes, without the tokens that name
 * Electron and the app (`appName`), and with the version of Chrome cut to its major, `Chrome/156.0.0.0`, as Chrome
 * itself sends it.
 */
export function chromeUserAgent(fallback: string, appName: string): string {
  const app = appName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  return fallback
    .replace(/ Electron\/\S+/g, '')
    .replace(new RegExp(` ${app}/\\S+`, 'g'), '')
    .replace(/Chrome\/(\d+)[\d.]*/, 'Chrome/$1.0.0.0');
}

/**
 * The languages a plugin's session asks sites for, in the order of `languages`, the user's languages: after a language
 * with a region comes its base language, unless the next language has the same base, as Chrome builds the list, so
 * `en-US, ru-RU` asks for `en-US,en,ru-RU,ru`. A language already listed is not listed again.
 */
export function acceptLanguages(languages: readonly string[]): string {
  const list: string[] = [];
  const add = (language: string) => {
    if (!list.includes(language)) {
      list.push(language);
    }
  };

  languages.forEach((language, index) => {
    const base = baseOf(language);
    const following = languages[index + 1];

    add(language);

    if (following === undefined || baseOf(following) !== base) {
      add(base);
    }
  });

  return list.join(',');
}

function baseOf(language: string): string {
  return language.split('-')[0];
}
