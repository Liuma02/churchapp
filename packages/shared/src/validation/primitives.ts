import { z } from 'zod';

export const id = z.number().int().positive();
export const name = z.string().trim().min(1, 'Enter a name').max(120, 'Names are limited to 120 characters');
export const colour = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a colour such as #1a2b3c');
export const FONT_FAMILIES = ['Source Serif 4', 'Archivo', 'Inter', 'Georgia', 'Segoe UI', 'Arial'] as const;
