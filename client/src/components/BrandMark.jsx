// 鹏山校园墙校徽：使用站点图标 logo.png
export default function BrandMark({ size = 34 }) {
  return (
    <span className="logo-mark" style={{ width: size, height: size }} aria-hidden="true">
      <img src="/logo.png" alt="" width={size} height={size} />
    </span>
  );
}
