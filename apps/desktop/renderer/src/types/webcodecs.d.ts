// Chromium features that TypeScript's own library does not describe yet.
interface MediaStreamTrackProcessor { readonly readable: ReadableStream<VideoFrame> }
declare const MediaStreamTrackProcessor: { new (init: { track: MediaStreamTrack; maxBufferSize?: number }): MediaStreamTrackProcessor };
interface MediaStreamTrackGenerator extends MediaStreamTrack { readonly writable: WritableStream<VideoFrame> }
declare const MediaStreamTrackGenerator: { new (init: { kind: 'video' }): MediaStreamTrackGenerator };
