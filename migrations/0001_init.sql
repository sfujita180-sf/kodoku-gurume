CREATE TABLE shops (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  pref TEXT NOT NULL DEFAULT '',
  area TEXT NOT NULL DEFAULT '',
  genres TEXT NOT NULL,            -- JSON配列
  status TEXT NOT NULL DEFAULT 'open',  -- open / closed / moved
  note TEXT NOT NULL DEFAULT '',
  episodes TEXT NOT NULL,          -- JSON配列
  -- 以下は Google Places 由来。再投入(seed)では上書きしない
  place_id TEXT,
  address TEXT,
  lat REAL,
  lng REAL,
  google_name TEXT,
  google_status TEXT,
  geo_query TEXT,                  -- 手動で直した検索語
  geo_at INTEGER                   -- 最後に取得を試みた時刻(秒)
);
CREATE TABLE users (email TEXT PRIMARY KEY, id TEXT NOT NULL UNIQUE, name TEXT NOT NULL);
CREATE TABLE visits (
  id TEXT PRIMARY KEY,
  shop_id TEXT NOT NULL REFERENCES shops(id),
  user_id TEXT NOT NULL,
  visited_on TEXT NOT NULL,
  rating INTEGER CHECK (rating BETWEEN 1 AND 5),
  memo TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE TABLE photos (
  id TEXT PRIMARY KEY,
  shop_id TEXT NOT NULL REFERENCES shops(id),
  user_id TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE reactions (
  shop_id TEXT NOT NULL REFERENCES shops(id),
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('like','star')),
  PRIMARY KEY (shop_id, user_id, kind)
);
CREATE TABLE comments (
  id TEXT PRIMARY KEY,
  shop_id TEXT NOT NULL REFERENCES shops(id),
  user_id TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_visits_shop ON visits(shop_id);
CREATE INDEX idx_photos_shop ON photos(shop_id);
CREATE INDEX idx_comments_shop ON comments(shop_id);
