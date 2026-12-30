import type { ReactNode } from 'react';
import { Heading, Text } from '@urapps/ui';

import { Thumbnail } from '../../../../components';

import classes from './download-row.module.css';

/** The height of a row of the queue or of the history, the space below it included, in pixels. */
export const DOWNLOAD_ROW_HEIGHT = 80;

interface DownloadRowProps {
  /** What the item is called: its title, or the name of its file. */
  title: string;
  /** The name of the item's plugin. */
  plugin: string;
  /** The address of the item's thumbnail on the media host, if it has one. */
  thumbnail?: string;
  /** Where the item stands, in words. */
  status: ReactNode;
  /** A line more about the item, if there is one: how far it has got, or what else there is to tell. */
  children?: ReactNode;
  /** What the user can do with the item. */
  actions: ReactNode;
}

/**
 * A download item, in the queue or in the history, in a row of one height: its thumbnail, what it is called, its plugin
 * and where it stands, a line more about it, and what the user can do with it. A line too long for the row ends with an
 * ellipsis. What the plugin wrote is shown with its own direction, so that it cannot turn the text around it.
 */
export function DownloadRow({ title, plugin, thumbnail, status, children, actions }: DownloadRowProps) {
  return (
    <div className={classes.row}>
      <span className={classes.thumbnail}>{thumbnail !== undefined && <Thumbnail url={thumbnail} />}</span>
      <div className={classes.body}>
        <Heading tag="h3" size="2xs" className={classes.line} dir="auto">
          {title}
        </Heading>
        <div className={classes.line}>
          <Text tag="span" size="xs" color="secondary" dir="auto">
            {plugin}
          </Text>
          <Text tag="span" size="xs" color="secondary">
            {' · '}
          </Text>
          {status}
        </div>
        {children !== undefined && <div className={classes.line}>{children}</div>}
      </div>
      <div className={classes.actions}>{actions}</div>
    </div>
  );
}
