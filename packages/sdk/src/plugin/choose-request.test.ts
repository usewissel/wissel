import { describe, expect, it } from 'vitest';

import { toChooseRequestData } from './choose-request.js';

describe('toChooseRequestData', () => {
  it("keeps the title, the question remembered and the fields the picker shows, leaving out the plugin's own", () => {
    const options = [
      {
        id: '1080p',
        label: '1080p',
        details: 'MP4, H.264',
        size: 1_500_000_000,
        thumbnail: 'https://archive.org/services/img/x',
        streams: [{ url: 'https://ia800.us.archive.org/x/x.mp4' }],
      },
      { id: 'audio', label: 'Audio only', extension: '.mp3' },
    ];

    expect(toChooseRequestData({ title: 'A film', options, rememberAs: 'quality' })).toStrictEqual({
      title: 'A film',
      options: [
        {
          id: '1080p',
          label: '1080p',
          details: 'MP4, H.264',
          size: 1_500_000_000,
          thumbnail: 'https://archive.org/services/img/x',
        },
        { id: 'audio', label: 'Audio only', details: undefined, size: undefined, thumbnail: undefined },
      ],
      rememberAs: 'quality',
    });
  });

  it('passes on as it is what is not a request with options, or an option that is not an object', () => {
    for (const request of [null, 'pick one', { title: 'A film' }, { options: 'all' }]) {
      expect(toChooseRequestData(request as never)).toBe(request);
    }

    expect(toChooseRequestData({ options: [null, 'audio'] } as never)).toEqual({ options: [null, 'audio'] });
  });
});
