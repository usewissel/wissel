import { useEffect, useEffectEvent } from 'react';

const TEXT_TYPES = ['text/uri-list', 'text/plain'];

/**
 * Takes what is dropped anywhere on the window as a link: the lines of `text/uri-list` but its comments, or else the
 * text of `text/plain`, which `onDrop` receives. A drag that carries neither, as one of files alone does, is not taken.
 */
export function useLinkDrop(onDrop: (text: string) => void): void {
  const drop = useEffectEvent(onDrop);

  useEffect(() => {
    function takeDragOver(event: DragEvent): void {
      if (event.dataTransfer && carriesText(event.dataTransfer)) {
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
      }
    }

    function takeDrop(event: DragEvent): void {
      if (event.dataTransfer && carriesText(event.dataTransfer)) {
        event.preventDefault();
        drop(droppedText(event.dataTransfer));
      }
    }

    document.addEventListener('dragover', takeDragOver);
    document.addEventListener('drop', takeDrop);

    return () => {
      document.removeEventListener('dragover', takeDragOver);
      document.removeEventListener('drop', takeDrop);
    };
  }, []);
}

function carriesText(data: DataTransfer): boolean {
  return data.types.some((type) => TEXT_TYPES.includes(type));
}

function droppedText(data: DataTransfer): string {
  const links = data
    .getData('text/uri-list')
    .split(/\r?\n/)
    .filter((line) => line !== '' && !line.startsWith('#'));

  return links.length > 0 ? links.join('\n') : data.getData('text/plain');
}
