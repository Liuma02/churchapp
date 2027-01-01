import type { MediaItem } from '@studio/shared';
import { createContext, useContext } from 'react';

/** The media files known to this window, so that any stage can draw a theme's background or a logo. */
export const MediaContext = createContext<readonly MediaItem[]>([]);
export const useMedia = (id: number | null | undefined): MediaItem | null => { const all = useContext(MediaContext); return id ? (all.find((m) => m.id === id) ?? null) : null; };
export const mediaUrl = (id: number): string => `studio-media://library/${id}`;
export const recordingUrl = (id: number): string => `studio-media://recording/${id}`;
