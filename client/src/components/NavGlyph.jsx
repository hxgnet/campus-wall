import React from 'react';

const SHAPES = {
  home: <><path d="m3 10 9-7 9 7"/><path d="M5 9v11h14V9"/><path d="M9 20v-6h6v6"/></>,
  calendar: <><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M16 3v4M8 3v4M3 10h18"/><path d="M8 14h3M8 17h3"/></>,
  message: <><path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H6l-3 2v-6.5A7.5 7.5 0 1 1 20 11.5Z"/><path d="M8 10h7M8 14h5"/></>,
  users: <><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 5a3.5 3.5 0 0 1 0 6.8M18 14a5.5 5.5 0 0 1 3.5 5"/></>,
  location: <><path d="M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/></>,
  'shopping-bag': <><path d="M5 8h14l1 13H4L5 8Z"/><path d="M9 9V6a3 3 0 0 1 6 0v3"/></>,
  wallet: <><rect x="3" y="6" width="18" height="15" rx="3"/><path d="M3 9V6a2 2 0 0 1 2-2h13"/><path d="M15 13h6v4h-6a2 2 0 0 1 0-4Z"/></>,
  info: <><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 7h.01"/></>,
  settings: <><circle cx="12" cy="12" r="3"/><path d="m19.4 15 .1.1 1.2 2.1-2 2-2.1-1.2-.1-.1a7.7 7.7 0 0 1-2 .8l-.1.1-.3 2.3h-2.8l-.3-2.3-.1-.1a7.7 7.7 0 0 1-2-.8l-.1.1-2.1 1.2-2-2 1.2-2.1.1-.1a7.7 7.7 0 0 1-.8-2l-.1-.1L2 12.6V9.8l2.3-.3.1-.1a7.7 7.7 0 0 1 .8-2l-.1-.1-1.2-2.1 2-2 2.1 1.2.1.1a7.7 7.7 0 0 1 2-.8l.1-.1.3-2.3h2.8l.3 2.3.1.1a7.7 7.7 0 0 1 2 .8l.1-.1 2.1-1.2 2 2-1.2 2.1-.1.1a7.7 7.7 0 0 1 .8 2l.1.1 2.3.3v2.8l-2.3.3-.1.1a7.7 7.7 0 0 1-.8 2Z" transform="translate(1.2 1.2) scale(.9)"/></>,
  search: <><circle cx="10.8" cy="10.8" r="6.8"/><path d="m16 16 4.5 4.5"/></>,
  plus: <><path d="M12 5v14M5 12h14"/></>,
  user: <><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></>,
};

export default function NavGlyph({ name, size = 20 }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{SHAPES[name] || SHAPES.info}</svg>;
}
