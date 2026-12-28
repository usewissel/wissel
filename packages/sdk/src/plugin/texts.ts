/** A placeholder in a plugin's text: a name between braces, such as `{title}`. */
const PLACEHOLDER = /\{([A-Za-z_][A-Za-z0-9_]*)\}/g;

/** The values a plugin's text is filled in with, by the names of its placeholders. */
export type TextValues = Readonly<Record<string, string | number>>;

/**
 * The function that gives the plugin its texts out of `texts`, by key: the text of `key`, with every placeholder in it
 * replaced by the value of its name among `values`, a number written as `String` writes it. Braces around anything but
 * a name are kept as they are. A key with no text throws a `RangeError`, and a placeholder with no value a `TypeError`.
 */
export function createText(texts: Readonly<Record<string, string>>): (key: string, values?: TextValues) => string {
  return (key, values = {}) => {
    if (!Object.hasOwn(texts, key)) {
      throw new RangeError(`The plugin's locale files have no text ${key}`);
    }

    return texts[key].replace(PLACEHOLDER, (_placeholder, name: string) => {
      if (!Object.hasOwn(values, name)) {
        throw new TypeError(`The text ${key} needs a value for {${name}}`);
      }

      return String(values[name]);
    });
  };
}
