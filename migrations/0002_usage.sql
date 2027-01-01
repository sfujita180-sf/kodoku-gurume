-- 課金対象の API 呼び出し回数(月ごと)
CREATE TABLE api_usage (month TEXT PRIMARY KEY, photos INTEGER NOT NULL DEFAULT 0);
