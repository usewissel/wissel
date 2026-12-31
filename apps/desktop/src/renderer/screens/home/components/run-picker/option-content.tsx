import { Text } from '@urapps/ui';
import { useTranslation } from 'react-i18next';

import type { OpenPicker } from '../../../../../shared/ipc/pickers';
import { formatSize, Thumbnail } from '../../../../components';

import classes from './run-picker.module.css';

interface OptionContentProps {
  option: OpenPicker['options'][number];
  /** The address the option's thumbnail is shown from, if it has one. */
  thumbnailUrl: string;
  /** Whether the picker shows a column of thumbnails, in which an option without one leaves its place empty. */
  thumbnails: boolean;
}

/**
 * What an option of a picker shows: its thumbnail, its label and details, each with its own direction, so that what
 * the plugin wrote cannot turn the text around it, and its size.
 */
export function OptionContent({ option, thumbnailUrl, thumbnails }: OptionContentProps) {
  const { i18n } = useTranslation();

  return (
    <>
      {thumbnails && <span className={classes.thumbnail}>{option.thumbnail && <Thumbnail url={thumbnailUrl} />}</span>}
      <span className={classes.text}>
        <Text tag="span" dir="auto">
          {option.label}
        </Text>
        {option.details !== undefined && (
          <Text tag="span" size="xs" color="secondary" dir="auto">
            {option.details}
          </Text>
        )}
      </span>
      {option.size !== undefined && (
        <Text tag="span" size="xs" color="secondary" className={classes.size}>
          {formatSize(option.size, i18n.language)}
        </Text>
      )}
    </>
  );
}
