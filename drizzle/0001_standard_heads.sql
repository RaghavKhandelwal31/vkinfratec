INSERT INTO categories (id, name_en, name_hi, sort_order, is_active) VALUES
  ('cat_fuel', 'Vehicle & Machine', 'गाड़ी और मशीन', 10, 1),
  ('cat_labor', 'Labour & Staff', 'मजदूरी और स्टाफ', 20, 1),
  ('cat_site', 'Food & Site', 'राशन और साइट', 30, 1),
  ('cat_party', 'Transfer & Party', 'ट्रांसफर और पार्टी', 40, 1),
  ('cat_office', 'Office & Others', 'ऑफिस और अन्य', 50, 1)
ON CONFLICT(id) DO UPDATE SET
  name_en = excluded.name_en,
  name_hi = excluded.name_hi,
  sort_order = excluded.sort_order,
  is_active = 1;

UPDATE categories
SET is_active = 0
WHERE id NOT IN ('cat_fuel', 'cat_labor', 'cat_site', 'cat_party', 'cat_office');

INSERT INTO heads (id, category_id, name_en, name_hi, sort_order, is_active) VALUES
  ('hd_maintenance', 'cat_fuel', 'Maintenance', 'मेंटेनेंस / मरम्मत', 10, 1),
  ('hd_petrol', 'cat_fuel', 'Petrol', 'पेट्रोल', 20, 1),
  ('hd_diesel', 'cat_fuel', 'Diesel', 'डीज़ल', 30, 1),
  ('hd_machine_rent', 'cat_fuel', 'Machine Rent', 'मशीन किराया', 40, 1),
  ('hd_peti_contractor', 'cat_labor', 'Peti Contractor', 'पेटी ठेकेदार', 50, 1),
  ('hd_labour', 'cat_labor', 'Labour', 'लेबर / मजदूरी', 60, 1),
  ('hd_salary', 'cat_labor', 'Salary', 'सैलरी / वेतन', 70, 1),
  ('hd_food', 'cat_site', 'Food', 'खाना / नाश्ता', 80, 1),
  ('hd_ration', 'cat_site', 'Ration', 'राशन', 90, 1),
  ('hd_rent', 'cat_site', 'Rent', 'किराया', 100, 1),
  ('hd_electricity', 'cat_site', 'Electricity', 'बिजली बिल', 110, 1),
  ('hd_transfer', 'cat_party', 'Transfer', 'ट्रांसफर', 120, 1),
  ('hd_party_payment', 'cat_party', 'Party Payment', 'पार्टी पेमेंट', 130, 1),
  ('hd_office', 'cat_office', 'Office', 'ऑफिस खर्च', 140, 1),
  ('hd_others', 'cat_office', 'Others', 'अन्य खर्च', 150, 1)
ON CONFLICT(id) DO UPDATE SET
  category_id = excluded.category_id,
  name_en = excluded.name_en,
  name_hi = excluded.name_hi,
  sort_order = excluded.sort_order,
  is_active = 1;

UPDATE heads
SET is_active = 0
WHERE id NOT IN (
  'hd_maintenance', 'hd_petrol', 'hd_diesel', 'hd_machine_rent',
  'hd_peti_contractor', 'hd_labour', 'hd_salary',
  'hd_food', 'hd_ration', 'hd_rent', 'hd_electricity',
  'hd_transfer', 'hd_party_payment',
  'hd_office', 'hd_others'
);
