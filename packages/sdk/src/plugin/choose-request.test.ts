import { describe, expect, it } from 'vitest';

import { toChooseManyRequestData, toChooseRequestData } from './choose-request.js';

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

  it("leaves out an option's checked, which is the plugin's own in a choice of one", () => {
    const options = [{ id: 'a', label: 'A', checked: true }];

    expect(toChooseRequestData({ options })).toStrictEqual({
      options: [{ id: 'a', label: 'A', details: undefined, size: undefined, thumbnail: undefined }],
    });
  });

  it("passes on the request's other fields as they are, for the host's schema to refuse", () => {
    expect(toChooseRequestData({ options: [{ id: 'a', label: 'A' }], multiple: true } as never)).toEqual({
      options: [{ id: 'a', label: 'A' }],
      multiple: true,
    });
  });

  it('passes on as it is what is not a request with options, or an option that is not an object', () => {
    for (const request of [null, 'pick one', { title: 'A film' }, { options: 'all' }]) {
      expect(toChooseRequestData(request as never)).toBe(request);
      expect(toChooseManyRequestData(request as never)).toBe(request);
    }

    expect(toChooseRequestData({ options: [null, 'audio'] } as never)).toEqual({ options: [null, 'audio'] });
    expect(toChooseManyRequestData({ options: [null, 'audio'] } as never)).toEqual({ options: [null, 'audio'] });
  });
});

describe('toChooseManyRequestData', () => {
  it("keeps the title and the fields the picker of several shows, whether checked at first included, leaving out the plugin's own", () => {
    const options = [
      { id: 'road', label: 'Road', details: 'Tracks: 31', size: 250_000_000, checked: true, tracks: ['a', 'b'] },
      { id: 'calm', label: 'Calm', thumbnail: 'https://example.com/calm.jpg', playlistId: 7 },
    ];

    expect(toChooseManyRequestData({ title: 'Playlists', options })).toStrictEqual({
      title: 'Playlists',
      options: [
        { id: 'road', label: 'Road', details: 'Tracks: 31', size: 250_000_000, thumbnail: undefined, checked: true },
        {
          id: 'calm',
          label: 'Calm',
          details: undefined,
          size: undefined,
          thumbnail: 'https://example.com/calm.jpg',
          checked: undefined,
        },
      ],
    });
  });

  it('passes on a question to remember, for the host to refuse', () => {
    expect(toChooseManyRequestData({ options: [{ id: 'a', label: 'A' }], rememberAs: 'quality' } as never)).toEqual({
      options: [{ id: 'a', label: 'A' }],
      rememberAs: 'quality',
    });
  });
});
