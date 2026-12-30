import type { ReactNode } from 'react';
import { Heading, Text } from '@urapps/ui';

import { Thumbnail } from '../../../../components';

import classes from './download-row.module.css';

interface DownloadRowProps {
  /** What the item is called: its title, or the name of its file. */
  title: string;
  /** The name of the item's plugin. */
  plugin: string;
  /** The address of the item's thumbnail on the media host, if it has one. */
  thumbnail?: string;
  /** Where the item stands. */
  children: ReactNode;
  /** What the user can do with the item. */
  actions: ReactNode;
}

/**
 * A download item, in the queue or in the history: its thumbnail, what it is called, its plugin, where it stands and
 * what the user can do with it. What the plugin wrote is shown with its own direction, so that it cannot turn the text
 * around it.
 */
export function DownloadRow({ title, plugin, thumbnail, children, actions }: DownloadRowProps) {
  return (
    <li className={classes.row}>
      <span className={classes.thumbnail}>{thumbnail !== undefined && <Thumbnail url={thumbnail} />}</span>
      <div className={classes.body}>
        <Heading tag="h3" size="2xs" className={classes.title} dir="auto">
          {title}
        </Heading>
        <Text size="xs" color="secondary">
          {plugin}
        </Text>
        {children}
      </div>
      <div className={classes.actions}>{actions}</div>
    </li>
  );
}
