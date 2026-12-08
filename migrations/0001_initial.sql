CREATE TABLE households (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    display_config TEXT NOT NULL
);
INSERT INTO households VALUES (
    'home', '我的家',
    '{"title":"家的日常","refresh_seconds":900,"expiring_days":3}'
);

CREATE TABLE ingredients (
    id TEXT PRIMARY KEY,
    household_id TEXT NOT NULL REFERENCES households(id),
    name TEXT NOT NULL,
    category TEXT NOT NULL,
    quantity REAL NOT NULL CHECK(quantity > 0),
    unit TEXT NOT NULL,
    purchased_on TEXT NOT NULL,
    expires_on TEXT NOT NULL,
    location TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    CHECK(expires_on >= purchased_on)
);
CREATE INDEX ingredients_household_expiry ON ingredients(household_id, expires_on);

CREATE TABLE chores (
    id TEXT PRIMARY KEY,
    household_id TEXT NOT NULL REFERENCES households(id),
    title TEXT NOT NULL,
    assignee TEXT NOT NULL,
    due_on TEXT NOT NULL,
    completed INTEGER NOT NULL DEFAULT 0,
    version INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX chores_household_due ON chores(household_id, due_on);

CREATE TABLE devices (
    id TEXT PRIMARY KEY,
    household_id TEXT NOT NULL REFERENCES households(id),
    name TEXT NOT NULL,
    width INTEGER NOT NULL,
    height INTEGER NOT NULL,
    token_hash TEXT NOT NULL,
    config_override TEXT,
    last_seen TEXT,
    created_at TEXT NOT NULL
);
