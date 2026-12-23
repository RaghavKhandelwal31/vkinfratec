-- Add ownership flag ('own' | 'rented') to site_machines
ALTER TABLE site_machines
  ADD COLUMN IF NOT EXISTS ownership text NOT NULL DEFAULT 'own'
  CHECK (ownership IN ('own', 'rented'));
