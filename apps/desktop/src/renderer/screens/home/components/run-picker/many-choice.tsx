import { useState } from 'react';
import { Button } from '@urapps/ui';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';

import { pickerThumbnailUrl } from '../../../../../shared/ipc/media';
import type { OpenPicker } from '../../../../../shared/ipc/pickers';
import { formatSize } from '../../../../components';

import { checkedTotal } from './checked-total';
import type { CheckedTotal } from './checked-total';
import { OptionContent } from './option-content';
import classes from './run-picker.module.css';

interface ManyChoiceProps {
  picker: Extract<OpenPicker, { kind: 'many' }>;
  /** Whether the picker is being answered, which leaves nothing in it to change meanwhile. */
  answering: boolean;
  /** Answers the picker with the ids of the options checked, in the order of the options. */
  onAnswer: (ids: string[]) => void;
}

/**
 * The options of a picker of several, each with a box to check, those the plugin checked at first checked; buttons that
 * check all of them and none of them; and a button that answers with the options checked, none of them included,
 * telling how many there are and their size.
 */
export function ManyChoice({ picker, answering, onAnswer }: ManyChoiceProps) {
  const { t, i18n } = useTranslation();
  const [checked, setChecked] = useState(
    () => new Set(picker.options.filter((option) => option.checked).map((option) => option.id))
  );
  const thumbnails = picker.options.some((option) => option.thumbnail);

  function check(id: string, on: boolean) {
    setChecked((current) => {
      const next = new Set(current);

      if (on) {
        next.add(id);
      } else {
        next.delete(id);
      }

      return next;
    });
  }

  return (
    <>
      <div className={classes.actions}>
        <Button
          size="s"
          variant="ghost"
          color="secondary"
          disabled={answering || checked.size === picker.options.length}
          onClick={() => setChecked(new Set(picker.options.map((option) => option.id)))}>
          {t('home.runs.picker.many.all')}
        </Button>
        <Button
          size="s"
          variant="ghost"
          color="secondary"
          disabled={answering || checked.size === 0}
          onClick={() => setChecked(new Set())}>
          {t('home.runs.picker.many.none')}
        </Button>
      </div>
      <ul className={classes.options}>
        {picker.options.map((option, index) => (
          <li key={option.id}>
            <label className={classes.option}>
              <input
                type="checkbox"
                className={classes.checkbox}
                checked={checked.has(option.id)}
                disabled={answering}
                onChange={(event) => check(option.id, event.target.checked)}
              />
              <OptionContent
                option={option}
                thumbnailUrl={pickerThumbnailUrl(picker.token, index)}
                thumbnails={thumbnails}
              />
            </label>
          </li>
        ))}
      </ul>
      <div className={classes.confirm}>
        <Button
          size="s"
          disabled={answering}
          onClick={() =>
            onAnswer(picker.options.filter((option) => checked.has(option.id)).map((option) => option.id))
          }>
          {confirmLabel(checkedTotal(picker.options, checked), t, i18n.language)}
        </Button>
      </div>
    </>
  );
}

/**
 * The label of the button that answers a picker of several: how many options are checked, and their size, told as
 * the least it may be when some of them have none.
 */
function confirmLabel({ count, size }: CheckedTotal, t: TFunction, language: string): string {
  if (count === 0) {
    return t('home.runs.picker.many.confirmNone');
  }

  if (size === undefined) {
    return t('home.runs.picker.many.confirm', { count });
  }

  return t(size.complete ? 'home.runs.picker.many.confirmSize' : 'home.runs.picker.many.confirmAtLeast', {
    count,
    size: formatSize(size.bytes, language),
  });
}
