import type { ThemeId } from '../types';

export const THEMES: Record<ThemeId, { name: string; colors: string[] }> = {
  classic: { name: 'Studio', colors: ['#5B5BD6', '#2FB4A3', '#F2994A', '#E5637B', '#8E7CC3', '#F2C94C', '#4C9AD9', '#7FB069'] },
  ocean: { name: 'Ocean', colors: ['#0E7C86', '#1B4965', '#5FA8D3', '#62B6CB', '#CAE9FF', '#2D6A4F', '#7B9EA8', '#3A506B'] },
  sunset: { name: 'Sunset', colors: ['#F25C54', '#F7B267', '#F4845F', '#8F2D56', '#FFBC42', '#D81159', '#6A4C93', '#FF9F1C'] },
  forest: { name: 'Forest', colors: ['#2D6A4F', '#52B788', '#95D5B2', '#8A5A44', '#B7B7A4', '#386641', '#A98467', '#6B9080'] },
  mono: { name: 'Mono', colors: ['#2B2A33', '#6F6B7B', '#9A96A6', '#B9B5C4', '#D5D1DE', '#45434F', '#7F7B8C', '#E3E0EA'] },
};
export const SWATCHES = ['#5B5BD6', '#2FB4A3', '#F2994A', '#E5637B', '#8E7CC3', '#F2C94C', '#4C9AD9', '#7FB069', '#0E7C86', '#D64550'];
