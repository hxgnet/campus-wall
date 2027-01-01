import React from 'react';
import { AppIcon } from './IconPicker.jsx';
const ALIASES={home:'House',calendar:'CalendarDays',message:'MessageCircle','message-circle':'MessageCircle',users:'Users',location:'MapPin','shopping-bag':'ShoppingBag',wallet:'Wallet',info:'Info',settings:'Settings',search:'Search',plus:'Plus',user:'UserRound',heart:'Heart',bell:'Bell',bookmark:'Bookmark',palette:'Palette',database:'Database','user-round-cog':'UserCog','circle-help':'CircleHelp'};
export default function NavGlyph({name,size=20}){return <AppIcon name={ALIASES[name]||name||'FileText'} size={size}/>;}
