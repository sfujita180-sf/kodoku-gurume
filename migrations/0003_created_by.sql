-- 「一緒に行った人」の分をまとめて記録したとき、記録した人も削除できるようにする
ALTER TABLE visits ADD COLUMN created_by TEXT;
