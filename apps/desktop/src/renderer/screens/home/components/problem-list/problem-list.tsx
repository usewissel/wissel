import { Text } from '@urapps/ui';

import type { Problem } from '../../../../../shared/ipc/plugins';

import classes from './problem-list.module.css';

interface ProblemListProps {
  problems: Problem[];
}

/** The problems of a plugin's files, each after the file and the place in it that it is about. */
export function ProblemList({ problems }: ProblemListProps) {
  return (
    <ul className={classes.problems}>
      {problems.map(({ file, path, message }) => {
        const where = [file, path].filter((part) => part !== null).join(' › ');

        return (
          <li key={`${where}: ${message}`} className={classes.problem}>
            {where && <code className={classes.where}>{where}</code>}
            <Text tag="span" size="s">
              {message}
            </Text>
          </li>
        );
      })}
    </ul>
  );
}
