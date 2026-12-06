import { createPortal } from 'react-dom';

// 所有弹窗统一挂到 body，脱离页面滚动容器与 transform 影响，
// 始终以视口为基准居中显示在最高图层。
export default function Portal({ children }) {
  if (typeof document === 'undefined') return null;
  return createPortal(children, document.body);
}
