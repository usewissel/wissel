import { useId } from 'react';
import { Input, Select, Switch, Text } from '@urapps/ui';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';

import type { SettingsField } from '../../../../../shared/ipc/settings';

import classes from './plugin-settings.module.css';

interface SettingFieldProps {
  field: SettingsField;
  /** The text the user is editing in a text or number field, not saved yet, or `undefined` while they edit none. */
  draft: string | undefined;
  /** Whether the value last given for the field was not one its setting takes. */
  invalid: boolean;
  /** Takes the text of a text or number field as the user edits it. */
  onEdit: (text: string) => void;
  /** Saves the text of a text or number field being edited, as the field loses the focus or the user presses Enter. */
  onCommit: () => void;
  /** Saves the value of a toggle or a choice, as the user changes it. */
  onSave: (value: SettingsField['value']) => void;
}

/**
 * A field of a plugin's settings: its label, its description, and the control of its kind, which shows the text being
 * edited over the value saved, and tells under itself what values it takes once the user gives one it does not.
 */
export function SettingField({ field, draft, invalid, onEdit, onCommit, onSave }: SettingFieldProps) {
  const { t } = useTranslation();
  const labelId = useId();
  const descriptionId = useId();
  const described = field.description === undefined ? undefined : descriptionId;
  const problem = invalid ? invalidText(field, t) : undefined;
  const edited = {
    value: draft ?? String(field.value),
    status: invalid ? ('danger' as const) : ('default' as const),
    hint: problem,
    'aria-labelledby': labelId,
    'aria-describedby': described,
    'aria-invalid': invalid,
    onChange: (event: { target: { value: string } }) => onEdit(event.target.value),
    onBlur: onCommit,
    onKeyDown: (event: { key: string }) => {
      if (event.key === 'Enter') {
        onCommit();
      }
    },
  };

  return (
    <div className={classes.field}>
      <div className={classes.texts}>
        <Text tag="span" id={labelId} dir="auto">
          {field.label}
        </Text>
        {field.description !== undefined && (
          <Text size="s" color="secondary" id={descriptionId} dir="auto">
            {field.description}
          </Text>
        )}
      </div>
      {field.type === 'text' && <Input {...edited} type="text" maxLength={field.maxLength} dir="auto" />}
      {field.type === 'number' && (
        <Input {...edited} type="number" min={field.min} max={field.max} step={field.integer ? 1 : 'any'} />
      )}
      {field.type === 'toggle' && (
        <Switch
          checked={field.value}
          aria-labelledby={labelId}
          aria-describedby={described}
          onChange={(event) => onSave(event.target.checked)}
        />
      )}
      {field.type === 'choice' && (
        <Select
          options={field.options}
          value={field.value}
          aria-labelledby={labelId}
          aria-describedby={described}
          onChange={(_event, value) => onSave(String(value))}
        />
      )}
      {problem !== undefined && (
        <Text size="s" color="danger">
          {problem}
        </Text>
      )}
    </div>
  );
}

/** What values `field` takes, told to the user who gave it one it does not. */
function invalidText(field: SettingsField, t: TFunction): string {
  if (field.type === 'text') {
    return t('home.plugins.settings.invalid.text', { max: field.maxLength });
  }

  if (field.type !== 'number') {
    return t('home.plugins.settings.invalid.other');
  }

  const { min, max, integer } = field;

  if (min !== undefined && max !== undefined) {
    return integer
      ? t('home.plugins.settings.invalid.wholeBetween', { min, max })
      : t('home.plugins.settings.invalid.numberBetween', { min, max });
  }

  if (min !== undefined) {
    return integer
      ? t('home.plugins.settings.invalid.wholeAtLeast', { min })
      : t('home.plugins.settings.invalid.numberAtLeast', { min });
  }

  if (max !== undefined) {
    return integer
      ? t('home.plugins.settings.invalid.wholeAtMost', { max })
      : t('home.plugins.settings.invalid.numberAtMost', { max });
  }

  return integer ? t('home.plugins.settings.invalid.whole') : t('home.plugins.settings.invalid.number');
}
