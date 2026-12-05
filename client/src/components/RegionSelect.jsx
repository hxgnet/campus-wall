import { useState, useEffect } from 'react';

// 省/市/区 三级联动选择器。数据放在 client/public/region-tree.json（137KB），
// 运行时按需 fetch，不打进主包；模块级缓存保证同一页面多次实例只请求一次。
// 选择完成（到区县级）后通过 onChange 回传 { code: 6位地区码, name: '省/市/区县' }。
let treePromise = null;
function loadTree() {
  if (!treePromise) {
    treePromise = fetch('/region-tree.json', { cache: 'force-cache' })
      .then((r) => {
        if (!r.ok) throw new Error('region tree load failed');
        return r.json();
      })
      .catch(() => []);
  }
  return treePromise;
}

const PLACEHOLDER = '请选择';

export default function RegionSelect({ onChange }) {
  const [tree, setTree] = useState([]);
  const [province, setProvince] = useState('');
  const [city, setCity] = useState('');
  const [district, setDistrict] = useState('');

  useEffect(() => {
    let alive = true;
    loadTree().then((t) => { if (alive) setTree(t); });
    return () => { alive = false; };
  }, []);

  const provinceObj = tree.find((p) => p.code === province);
  const cities = provinceObj ? provinceObj.children || [] : [];
  const cityObj = cities.find((c) => c.code === city);
  const districts = cityObj ? cityObj.children || [] : [];

  const emit = (p, c, d) => {
    if (!p || !c || !d) { onChange?.(null); return; }
    const po = tree.find((x) => x.code === p);
    const co = po ? (po.children || []).find((x) => x.code === c) : null;
    const distObj = co ? (co.children || []).find((x) => x.code === d) : null;
    if (!po || !co || !distObj) { onChange?.(null); return; }
    onChange?.({ code: distObj.code, name: `${po.name}/${co.name}/${distObj.name}` });
  };

  const onProvince = (e) => {
    const v = e.target.value;
    setProvince(v); setCity(''); setDistrict('');
    emit(v, '', '');
  };
  const onCity = (e) => {
    const v = e.target.value;
    setCity(v); setDistrict('');
    emit(province, v, '');
  };
  const onDistrict = (e) => {
    const v = e.target.value;
    setDistrict(v);
    emit(province, city, v);
  };

  return (
    <div style={{ display: 'flex', gap: 8 }}>
      <select className="form-input" style={{ flex: 1 }} value={province} onChange={onProvince}>
        <option value="">{PLACEHOLDER}省</option>
        {tree.map((p) => (
          <option key={p.code} value={p.code}>{p.name}</option>
        ))}
      </select>
      <select className="form-input" style={{ flex: 1 }} value={city} onChange={onCity} disabled={!province}>
        <option value="">{PLACEHOLDER}市</option>
        {cities.map((c) => (
          <option key={c.code} value={c.code}>{c.name}</option>
        ))}
      </select>
      <select className="form-input" style={{ flex: 1 }} value={district} onChange={onDistrict} disabled={!city}>
        <option value="">{PLACEHOLDER}区/县</option>
        {districts.map((d) => (
          <option key={d.code} value={d.code}>{d.name}</option>
        ))}
      </select>
    </div>
  );
}
