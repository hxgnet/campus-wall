import { AppIcon } from '../components/IconPicker.jsx';
import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../AuthContext.jsx';
import { AppIcon } from '../components/IconPicker.jsx';
import PostCard from '../components/PostCard.jsx';

export default function Favorites() {
  const navigate = useNavigate();
  const { user, loading: authLoading } = useAuth();
  const [posts, setPosts] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (authLoading) return;
    if (!user) { navigate('/login'); return; }
    api.getFavorites().then(setPosts).catch(() => {}).finally(() => setLoading(false));
  }, [user, authLoading, navigate]);

  if (!user) return null;

  return (
    <div className="page favorites-page">
      <div className="container favorites-container">
        <header className="section-page-heading"><span className="page-eyebrow">SAVED · CAMPUS WALL</span><h1 className="page-title">我的收藏</h1><p>保存的帖子会集中显示在这里。</p></header>
        {loading ? <div className="loading">加载中...</div> :
          posts.length === 0 ? (
            <div className="empty"><div className="empty-icon"><AppIcon name="Star" size={28}/></div><div>还没有收藏的帖子</div></div>
          ) : posts.map((p) => <PostCard key={p.id} post={p} favorited onFavoriteChange={(id, isFavorited) => { if (!isFavorited) setPosts((current) => current.filter((item) => String(item.id) !== String(id))); }} />)
        }
      </div>
    </div>
  );
}
