import { useState } from 'react';

/** A thumbnail from the media host, left out if the host has none to give. */
export function Thumbnail({ url }: { url: string }) {
  const [failed, setFailed] = useState(false);

  return failed ? null : <img src={url} alt="" loading="lazy" onError={() => setFailed(true)} />;
}
