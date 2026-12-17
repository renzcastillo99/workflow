import type { ThemeId } from '../types';

export const THEMES: Record<ThemeId, { name: string; colors: string[] }> = {
  classic: { name: 'Classic', colors: ['#118DFF', '#12239E', '#E66C37', '#6B007B', '#E044A7', '#744EC2', '#D9B300', '#D64550'] },
  ocean: { name: 'Ocean', colors: ['#0E7C86', '#1B4965', '#5FA8D3', '#62B6CB', '#CAE9FF', '#2D6A4F', '#7B9EA8', '#3A506B'] },
  sunset: { name: 'Sunset', colors: ['#F25C54', '#F7B267', '#F4845F', '#8F2D56', '#FFBC42', '#D81159', '#6A4C93', '#FF9F1C'] },
  forest: { name: 'Forest', colors: ['#2D6A4F', '#52B788', '#95D5B2', '#8A5A44', '#B7B7A4', '#386641', '#A98467', '#6B9080'] },
  mono: { name: 'Mono', colors: ['#252423', '#605E5C', '#8A8886', '#A19F9D', '#C8C6C4', '#3B3A39', '#797775', '#D2D0CE'] },
};
export const SWATCHES = ['#118DFF', '#12239E', '#E66C37', '#6B007B', '#E044A7', '#744EC2', '#D9B300', '#D64550', '#0E7C86', '#2D6A4F'];
