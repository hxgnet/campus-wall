import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';

const STORAGE_KEY = 'campus-wall:custom-pages:v1';
const ICONS = ['📄','📚','🎨','📌','🌱','⭐','📝','🏫','💡','🎯'];

function readPages() {
  try {
    const value = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
    return Array.isArray(value) ? value.filter((x) => x && x.id && x.title) : [];
  } catch { return []; }
}
function savePages(pages) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(pages));
}

export default function CustomPages() {
  const { id } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const [pages, setPages] = useState(readPages);
  const current = useMemo(() => pages.find((p) => String(p.id) === String(id)), [pages, id]);
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState('');
  const [icon, setIcon] = useState('📄');
  const [content, setContent] = useState('');

  useEffect(() => {
    if (!id) { setEditing(false); return; }
    if (current) {
      setTitle(current.title);
      setIcon(current.icon || '📄');
      setContent(current.content || '');
      setEditing(Boolean(location.state?.startEditing));
    }
  }, [id, current?.id, location.state?.startEditing]);

  const persist = (next) => { setPages(next); savePages(next); };
  const createPage = () => {
    const page = { id: (globalThis.crypto?.randomUUID?.() || `p${Date.now()}-${Math.random().toString(36).slice(2,8)}`), title: '新页面', icon: '📄', content: '', updatedAt: Date.now() };
    persist([page, ...pages]);
    navigate(`/pages/${page.id}`, { state: { startEditing: true } });
  };
  const saveCurrent = () => {
    const cleanTitle = title.trim();
    if (!cleanTitle) { window.alert('请先填写页面名称'); return; }
    const next = pages.map((p) => String(p.id) === String(id) ? { ...p, title: cleanTitle, icon, content, updatedAt: Date.now() } : p);
    persist(next);
    setEditing(false);
  };
  const deleteCurrent = () => {
    if (!window.confirm('确定删除这个自定义页面吗？删除后无法恢复。')) return;
    persist(pages.filter((p) => String(p.id) !== String(id)));
    navigate('/pages');
  };

  if (!id) {
    return <main className="page custom-pages-page"><div className="container">
      <div className="custom-pages-heading"><div><span className="custom-eyebrow">MY WORKSPACE</span><h1 className="page-title">我的页面</h1><p>创建属于自己的内容页，独立保存和管理。</p></div><button className="btn btn-primary" onClick={createPage}>＋ 新建页面</button></div>
      <div className="custom-pages-note">📱 自定义页面目前保存在这台设备的浏览器 / App 数据中，不会自动同步到其他设备。</div>
      {pages.length ? <div className="custom-page-grid">{pages.map((p) => <Link className="custom-page-card" to={`/pages/${p.id}`} key={p.id}>
        <span className="custom-page-icon">{p.icon || '📄'}</span><span className="custom-page-card-main"><strong>{p.title}</strong><small>{(p.content || '还没有添加内容').slice(0, 52)}</small></span><span className="custom-page-arrow">›</span>
      </Link>)}</div> : <div className="custom-pages-empty"><span>🗂️</span><strong>还没有自定义页面</strong><p>点击“新建页面”，从一个空白页面开始。</p><button className="btn btn-primary" onClick={createPage}>创建第一个页面</button></div>}
      <div className="custom-pages-footer"><Link to="/">返回校园墙首页</Link></div>
    </div></main>;
  }

  if (!current) return <main className="page"><div className="container"><button className="back-btn" onClick={() => navigate('/pages')}>‹ 返回我的页面</button><div className="empty"><div className="empty-icon">📄</div>页面不存在或已被删除</div></div></main>;

  return <main className="page custom-pages-page"><div className="container">
    <div className="custom-page-toolbar"><button className="back-btn" onClick={() => navigate('/pages')}>‹ 我的页面</button><div className="custom-page-tools">{editing ? <><button className="btn btn-secondary" onClick={() => setEditing(false)}>取消</button><button className="btn btn-primary" onClick={saveCurrent}>保存</button></> : <><button className="btn btn-secondary" onClick={() => setEditing(true)}>编辑页面</button><button className="btn btn-danger" onClick={deleteCurrent}>删除</button></>}</div></div>
    {editing ? <section className="custom-page-editor">
      <span className="custom-eyebrow">PAGE EDITOR</span><h1 className="page-title">编辑自定义页面</h1>
      <label className="form-label">页面名称</label><input className="form-input" maxLength={40} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="给页面起个名字" />
      <label className="form-label custom-editor-label">页面图标</label><div className="custom-icon-picker">{ICONS.map((v) => <button type="button" key={v} className={icon === v ? 'selected' : ''} onClick={() => setIcon(v)}>{v}</button>)}</div>
      <label className="form-label custom-editor-label">页面内容</label><textarea className="form-textarea custom-page-textarea" maxLength={20000} value={content} onChange={(e) => setContent(e.target.value)} placeholder="在这里编写页面内容……支持换行，保存后即可预览。" />
      <div className="custom-editor-count">{content.length}/20000 字符</div><button className="btn btn-primary btn-block" onClick={saveCurrent}>保存页面</button>
    </section> : <article className="custom-page-view">
      <div className="custom-page-cover"><span>{current.icon || '📄'}</span><div><span className="custom-eyebrow">CUSTOM PAGE</span><h1>{current.title}</h1><small>我的自定义页面</small></div></div>
      <div className="custom-page-content">{current.content ? current.content : <span className="custom-page-placeholder">这个页面还没有内容，点击“编辑页面”开始添加。</span>}</div>
      <div className="custom-page-updated">最后编辑：{current.updatedAt ? new Date(current.updatedAt).toLocaleString() : '—'}</div>
    </article>}
  </div></main>;
}
