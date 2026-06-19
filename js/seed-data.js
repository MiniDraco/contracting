/* =========================================================================
 * Field-Flow · seed-data.js
 * Initial demo data: contractors, jobs, materials. Pure data, no behavior.
 * Numbers and IDs match the design doc (CT-7782 Jane Smith $750,
 * MAT-99 Bag of Concrete @ $5.75) so the smoke test asserts against them.
 * ========================================================================= */
(function () {
  const CFF = (window.CFF = window.CFF || {});

  const SEED_CONTRACTORS = [
    { id: 'c-mike',  name: 'Mike Torres',   trade: 'Plumbing',   color: '#ff8a3d' },
    { id: 'c-aisha', name: 'Aisha Patel',   trade: 'Electrical', color: '#3ddc84' },
    { id: 'c-john',  name: 'John Reyes',    trade: 'Drywall',    color: '#8ab0ff' },
    { id: 'c-dana',  name: 'Dana Whitfield', trade: 'Concrete',  color: '#ffc83d' },
  ];

  const SEED_MATERIAL_DB = [
    { sku: 'MAT-01', description: '2x4 Lumber (8ft)',         local_price: 6.00,  unit: 'each' },
    { sku: 'MAT-02', description: 'Copper Pipe (10ft, 1/2")', local_price: 12.00, unit: 'length' },
    { sku: 'MAT-03', description: 'Paint (Gallon, interior)', local_price: 45.00, unit: 'gallon' },
    { sku: 'MAT-04', description: 'Drywall Sheet (4x8)',      local_price: 14.50, unit: 'sheet' },
    { sku: 'MAT-05', description: 'Romex Wire 12/2 (25ft)',   local_price: 32.00, unit: 'roll' },
    { sku: 'MAT-06', description: 'Outlet Receptacle',        local_price: 2.75,  unit: 'each' },
    { sku: 'MAT-07', description: 'PVC Pipe (10ft, 2")',      local_price: 8.25,  unit: 'length' },
    { sku: 'MAT-08', description: 'Framing Nails (5lb box)',  local_price: 18.00, unit: 'box' },
    { sku: 'MAT-09', description: 'Drywall Screws (1lb)',     local_price: 7.50,  unit: 'box' },
    { sku: 'MAT-99', description: 'Bag of Concrete (80lb)',   local_price: 5.75,  unit: 'bag' },
    { sku: 'MAT-10', description: 'Joint Compound (5gal)',    local_price: 17.00, unit: 'bucket' },
    { sku: 'MAT-11', description: 'Tile - Ceramic 12"x12"',   local_price: 3.20,  unit: 'tile' },
  ];

  // Each job carries: photos[], timeline[] (computed lazily from events), acceptedBy.
  const SEED_JOBS = [
    {
      job_id: 'CT-7782',
      client_details: {
        name: 'Jane Smith',
        address: '456 Oak Ave, Macon, GA',
        coords: { lat: 32.8407, lng: -83.6324 },
        phone: '(478) 555-0198',
      },
      description: 'Kitchen sink leak under cabinet. Replace P-trap and shut-off valves.',
      trade: 'Plumbing',
      labor_fixed_price: 750.00,
      status: 'pending',
      acceptedBy: null,
      acceptedAt: null,
      timeLog: [],
      materials: [],
      photos: [],
      created_at: Date.now() - 3600000,
    },
    {
      job_id: 'CT-7783',
      client_details: {
        name: 'Ronald Green',
        address: '120 Pine St, Macon, GA',
        coords: { lat: 32.8265, lng: -83.6389 },
        phone: '(478) 555-0212',
      },
      description: 'Install 3 new ceiling fixtures in living room. Wiring already in place.',
      trade: 'Electrical',
      labor_fixed_price: 420.00,
      status: 'pending',
      acceptedBy: null,
      acceptedAt: null,
      timeLog: [],
      materials: [],
      photos: [],
      created_at: Date.now() - 1800000,
    },
    {
      job_id: 'CT-7784',
      client_details: {
        name: 'Patel Residence',
        address: '89 Cherry Lane, Warner Robins, GA',
        coords: { lat: 32.6130, lng: -83.6091 },
        phone: '(478) 555-0345',
      },
      description: 'Patch & paint drywall damage from water leak in den (approx 12 sq ft).',
      trade: 'Drywall',
      labor_fixed_price: 580.00,
      status: 'pending',
      acceptedBy: null,
      acceptedAt: null,
      timeLog: [],
      materials: [],
      photos: [],
      created_at: Date.now() - 600000,
    },
    {
      job_id: 'CT-7781',
      client_details: {
        name: 'Carla Ruiz',
        address: '22 Magnolia Dr, Macon, GA',
        coords: { lat: 32.8567, lng: -83.6125 },
        phone: '(478) 555-0177',
      },
      description: 'Build 3 concrete fence post footings along back lot line.',
      trade: 'Concrete',
      labor_fixed_price: 890.00,
      status: 'pending',
      acceptedBy: null,
      acceptedAt: null,
      timeLog: [],
      materials: [],
      photos: [],
      created_at: Date.now() - 7200000,
    },
  ];

  function initialState() {
    return {
      schemaVersion: 2,
      contractors: CFF.utils.clone(SEED_CONTRACTORS),
      jobs:        CFF.utils.clone(SEED_JOBS),
      materialDb:  CFF.utils.clone(SEED_MATERIAL_DB),
      invoices: [],
      events: [],
    };
  }

  CFF.seed = { SEED_CONTRACTORS, SEED_MATERIAL_DB, SEED_JOBS, initialState };
})();
