CREATE TABLE meals (
    id TEXT PRIMARY KEY,
    household_id TEXT NOT NULL REFERENCES households(id),
    meal_date TEXT NOT NULL,
    slot TEXT NOT NULL CHECK(slot IN ('breakfast', 'lunch', 'dinner', 'snack')),
    dishes TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    version INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX meals_household_date ON meals(household_id, meal_date);
