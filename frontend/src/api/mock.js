// ==================================================================
// Contract-exact in-browser mock for Green Campus API v1.
// Only used when import.meta.env.VITE_USE_MOCK === 'true' (see client.js).
// Mirrors docs/API_CONTRACT.md shapes, validation rules and error
// envelopes so views can be developed without the backend running.
// ==================================================================
import { ApiError } from './errors.js';

const STORAGE_KEY = 'greencampus_mock_db_v3';
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

export const META = Object.freeze({
  categories: [
    { id: 'water', label: 'Water', sdgs: [6, 12] },
    { id: 'electricity', label: 'Electricity', sdgs: [7, 13] },
    { id: 'waste', label: 'Waste', sdgs: [11, 12] },
    { id: 'green_space', label: 'Green Space', sdgs: [11, 13] },
    { id: 'other', label: 'Other', sdgs: [11] },
  ],
  statuses: [
    { id: 'pending', label: 'Pending' },
    { id: 'in_progress', label: 'In Progress' },
    { id: 'awaiting_verification', label: 'Awaiting Verification' },
    { id: 'resolved', label: 'Resolved' },
  ],
  priorities: [
    { id: 'low', label: 'Low' },
    { id: 'medium', label: 'Medium' },
    { id: 'high', label: 'High' },
  ],
  locations: [
    { id: 'main_block', name: 'Main Block', row: 0, col: 0 },
    { id: 'cse_block', name: 'CSE Block', row: 0, col: 1 },
    { id: 'library', name: 'Library', row: 0, col: 2 },
    { id: 'labs', name: 'Labs', row: 0, col: 3 },
    { id: 'canteen', name: 'Canteen', row: 1, col: 0 },
    { id: 'boys_hostel', name: 'Boys Hostel', row: 1, col: 1 },
    { id: 'girls_hostel', name: 'Girls Hostel', row: 1, col: 2 },
    { id: 'sports_ground', name: 'Sports Ground', row: 1, col: 3 },
    { id: 'parking', name: 'Parking', row: 2, col: 0 },
    { id: 'garden', name: 'Garden', row: 2, col: 1 },
  ],
  allowed_email_domains: ['greencampus.edu'],
});

const CAMPUS_ID_RE = /^[A-Z0-9][A-Z0-9/-]{3,23}$/;

const SDGS_BY_CATEGORY = {
  water: [6, 12],
  electricity: [7, 13],
  waste: [11, 12],
  green_space: [11, 13],
  other: [11],
};
const CATEGORY_IDS = Object.keys(SDGS_BY_CATEGORY);
const STATUS_IDS = ['pending', 'in_progress', 'awaiting_verification', 'resolved'];
const PRIORITY_IDS = ['low', 'medium', 'high'];
const ROLE_IDS = ['student', 'faculty', 'admin', 'staff'];
const LOCATION_BY_ID = new Map(META.locations.map((loc) => [loc.id, loc]));
const LOCATION_IDS = new Set(LOCATION_BY_ID.keys());
const OVERDUE_HOURS = { high: 24, medium: 72, low: 168 };
const PRIORITY_RANK = { low: 1, medium: 2, high: 3 };
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;
const PHOTO_PREFIX_RE = /^data:image\/(jpeg|png|webp);base64,/i;

const IMPACT_WATER_LITRES_PER_DAY = 120;
const IMPACT_ENERGY_KWH_PER_DAY = 6;
const IMPACT_ASSUMPTIONS = [
  'Each resolved water issue is estimated to save 120 litres per day.',
  'Each resolved electricity issue is estimated to save 6 kWh per day.',
  'waste_resolved_count counts resolved issues in the waste category.',
  'Impact figures are illustrative demo estimates, not measured savings.',
];

// ------------------------------------------------------------ seed data
const SEED_USERS = [
  { id: 1, key: 'admin', name: 'Aarav Sharma', email: 'admin@greencampus.edu', password: 'Admin@123', role: 'admin', department: '' },
  { id: 2, key: 'student', name: 'Priya Nair', email: 'student@greencampus.edu', password: 'Student@123', role: 'student', department: '', campus_id: '22CS1042' },
  { id: 3, key: 'faculty', name: 'Dr. Meera Iyer', email: 'faculty@greencampus.edu', password: 'Faculty@123', role: 'faculty', department: '', campus_id: 'FAC-CSE-018' },
  { id: 4, key: 'water_staff', name: 'Ravi Kumar', email: 'water.staff@greencampus.edu', password: 'Staff@123', role: 'staff', department: 'water' },
  { id: 5, key: 'electricity_staff', name: 'Suresh Reddy', email: 'electricity.staff@greencampus.edu', password: 'Staff@123', role: 'staff', department: 'electricity' },
  { id: 6, key: 'waste_staff', name: 'Kavitha Devi', email: 'waste.staff@greencampus.edu', password: 'Staff@123', role: 'staff', department: 'waste' },
  { id: 7, key: 'green_staff', name: 'Ramesh Naidu', email: 'green.staff@greencampus.edu', password: 'Staff@123', role: 'staff', department: 'green_space' },
  { id: 8, key: 'maintenance_staff', name: 'Kiran Rao', email: 'maintenance.staff@greencampus.edu', password: 'Staff@123', role: 'staff', department: 'other' },
];

const TINY_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

const ISSUE_SEEDS = [
  {
    "key": "water-leak-main-block-washroom",
    "reporter": "student",
    "title": "Water leak in main block washroom",
    "description": "The left basin tap on the ground floor keeps dripping even when fully closed, and water is pooling on the floor outside the washroom.",
    "category": "water",
    "priority": "high",
    "status": "in_progress",
    "assigned_to": "water_staff",
    "location_id": "main_block",
    "location_detail": "Ground-floor washroom, left basin",
    "photo": "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
    "age_hours": 30,
    "history": [
      {
        "status": "pending",
        "note": "",
        "by": "student",
        "after_hours": 0
      },
      {
        "status": "in_progress",
        "note": "Assigned to Ravi Kumar; plumber requested replacement washer.",
        "by": "admin",
        "after_hours": 4
      }
    ],
    "supported_by": [
      "faculty"
    ]
  },
  {
    "key": "water-cooler-tap-cse-block",
    "reporter": "faculty",
    "title": "Broken water cooler tap in CSE block",
    "description": "The drinking water cooler on the second floor has a broken tap. It runs continuously and wastes a lot of water every hour.",
    "category": "water",
    "priority": "medium",
    "status": "awaiting_verification",
    "assigned_to": "water_staff",
    "location_id": "cse_block",
    "location_detail": "Second-floor lab corridor",
    "photo": null,
    "resolution_note": "Replaced the broken cooler tap and tested the water flow at the second-floor corridor cooler.",
    "resolution_photo": "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
    "age_hours": 80,
    "submitted_after_hours": 76,
    "history": [
      {
        "status": "pending",
        "note": "",
        "by": "faculty",
        "after_hours": 0
      },
      {
        "status": "in_progress",
        "note": "Assigned to Ravi Kumar.",
        "by": "admin",
        "after_hours": 8
      },
      {
        "status": "awaiting_verification",
        "note": "Replaced the broken cooler tap and tested the water flow at the second-floor corridor cooler.",
        "by": "water_staff",
        "after_hours": 76
      }
    ],
    "supported_by": [
      "student",
      "admin"
    ]
  },
  {
    "key": "library-restroom-tap-running",
    "reporter": "student",
    "title": "Restroom tap running non-stop in library",
    "description": "One of the taps in the first-floor restroom cannot be shut off. The sound of running water is constant and the basin is overflowing slowly.",
    "category": "water",
    "priority": "low",
    "status": "in_progress",
    "assigned_to": "water_staff",
    "location_id": "library",
    "location_detail": "First-floor restroom",
    "photo": null,
    "age_hours": 20,
    "history": [
      {
        "status": "pending",
        "note": "",
        "by": "student",
        "after_hours": 0
      },
      {
        "status": "in_progress",
        "note": "Assigned to Ravi Kumar; valve partly closed.",
        "by": "admin",
        "after_hours": 6
      }
    ],
    "supported_by": [
      "faculty"
    ]
  },
  {
    "key": "street-light-outage-canteen",
    "reporter": "student",
    "title": "Street light outage near canteen",
    "description": "Both street lights outside the canteen seating area are off after sunset, leaving the walkway very dark and unsafe for students.",
    "category": "electricity",
    "priority": "high",
    "status": "pending",
    "location_id": "canteen",
    "location_detail": "Outdoor seating area",
    "photo": null,
    "age_hours": 12,
    "history": [
      {
        "status": "pending",
        "note": "",
        "by": "student",
        "after_hours": 0
      }
    ],
    "supported_by": [
      "faculty",
      "admin"
    ]
  },
  {
    "key": "flickering-tube-lights-main-block",
    "reporter": "faculty",
    "title": "Flickering tube lights in lecture hall",
    "description": "Two tube lights in Room 204 flicker constantly and make it hard to read the board. One of them buzzes loudly during lectures.",
    "category": "electricity",
    "priority": "medium",
    "status": "in_progress",
    "assigned_to": "electricity_staff",
    "location_id": "main_block",
    "location_detail": "Room 204, second row",
    "photo": null,
    "age_hours": 10,
    "history": [
      {
        "status": "pending",
        "note": "",
        "by": "faculty",
        "after_hours": 0
      },
      {
        "status": "in_progress",
        "note": "Assigned to Suresh Reddy; electrician inspected the choke and ordered a replacement.",
        "by": "admin",
        "after_hours": 3
      }
    ],
    "supported_by": [
      "student"
    ]
  },
  {
    "key": "exposed-wire-near-parking",
    "reporter": "faculty",
    "title": "Exposed electrical wire near parking",
    "description": "A cable hanging from the lamp post beside the two-wheeler stand has exposed wires. It looks dangerous, especially after rain.",
    "category": "electricity",
    "priority": "high",
    "status": "awaiting_verification",
    "assigned_to": "electricity_staff",
    "location_id": "parking",
    "location_detail": "Beside the two-wheeler stand",
    "photo": "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
    "resolution_note": "Isolated the exposed lamp-post cable, fitted a weatherproof junction box and taped the live wires safely.",
    "age_hours": 40,
    "submitted_after_hours": 34,
    "history": [
      {
        "status": "pending",
        "note": "",
        "by": "faculty",
        "after_hours": 0
      },
      {
        "status": "in_progress",
        "note": "Assigned to Suresh Reddy.",
        "by": "admin",
        "after_hours": 6
      },
      {
        "status": "awaiting_verification",
        "note": "Isolated the exposed lamp-post cable, fitted a weatherproof junction box and taped the live wires safely.",
        "by": "electricity_staff",
        "after_hours": 34
      }
    ],
    "supported_by": [
      "student",
      "admin"
    ]
  },
  {
    "key": "sparking-socket-girls-hostel",
    "reporter": "student",
    "title": "Socket sparking in girls hostel common room",
    "description": "The TV plug socket in the common room sparked twice last evening and smells burnt. Students are afraid to use the common room.",
    "category": "electricity",
    "priority": "high",
    "status": "resolved",
    "assigned_to": "electricity_staff",
    "location_id": "girls_hostel",
    "location_detail": "Common room, TV point",
    "photo": null,
    "resolution_note": "Replaced the burnt common-room socket and removed the damaged wiring.",
    "age_hours": 60,
    "submitted_after_hours": 14,
    "resolved_after_hours": 18,
    "verified_by": "admin",
    "history": [
      {
        "status": "pending",
        "note": "",
        "by": "student",
        "after_hours": 0
      },
      {
        "status": "in_progress",
        "note": "Assigned to Suresh Reddy.",
        "by": "admin",
        "after_hours": 2
      },
      {
        "status": "awaiting_verification",
        "note": "Replaced the burnt common-room socket and removed the damaged wiring.",
        "by": "electricity_staff",
        "after_hours": 14
      },
      {
        "status": "resolved",
        "note": "Verified on site; socket replacement tested and safe.",
        "by": "admin",
        "after_hours": 18
      }
    ],
    "supported_by": [
      "faculty"
    ]
  },
  {
    "key": "overflowing-bins-behind-canteen",
    "reporter": "student",
    "title": "Overflowing bins behind canteen",
    "description": "The waste bins in the service lane behind the canteen have not been emptied for days. Garbage is spilling onto the ground and attracting flies.",
    "category": "waste",
    "priority": "medium",
    "status": "in_progress",
    "assigned_to": "waste_staff",
    "location_id": "canteen",
    "location_detail": "Service lane behind the kitchen",
    "photo": "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
    "age_hours": 26,
    "history": [
      {
        "status": "pending",
        "note": "",
        "by": "student",
        "after_hours": 0
      },
      {
        "status": "in_progress",
        "note": "Assigned to Kavitha Devi; extra pickup scheduled.",
        "by": "admin",
        "after_hours": 5
      }
    ],
    "supported_by": [
      "faculty",
      "admin"
    ]
  },
  {
    "key": "garbage-near-library-entrance",
    "reporter": "faculty",
    "title": "Garbage dumped near library entrance",
    "description": "Someone has dumped bags of garbage to the left of the library steps. It is blocking part of the ramp and smells bad in the afternoon.",
    "category": "waste",
    "priority": "medium",
    "status": "pending",
    "location_id": "library",
    "location_detail": "Left of the main steps",
    "photo": null,
    "age_hours": 50,
    "history": [
      {
        "status": "pending",
        "note": "",
        "by": "faculty",
        "after_hours": 0
      }
    ],
    "supported_by": [
      "student"
    ]
  },
  {
    "key": "litter-sports-ground-bleachers",
    "reporter": "student",
    "title": "Litter around sports ground bleachers",
    "description": "Plastic bottles and snack wrappers are scattered across the east bleachers after the weekend matches. The bins nearby are full as well.",
    "category": "waste",
    "priority": "low",
    "status": "resolved",
    "assigned_to": "waste_staff",
    "location_id": "sports_ground",
    "location_detail": "East bleachers",
    "photo": null,
    "resolution_note": "Cleared all litter from the east bleachers and placed two extra bins near the steps.",
    "age_hours": 110,
    "submitted_after_hours": 26,
    "resolved_after_hours": 30,
    "verified_by": "admin",
    "history": [
      {
        "status": "pending",
        "note": "",
        "by": "student",
        "after_hours": 0
      },
      {
        "status": "in_progress",
        "note": "Assigned to Kavitha Devi.",
        "by": "admin",
        "after_hours": 4
      },
      {
        "status": "awaiting_verification",
        "note": "Cleared all litter from the east bleachers and placed two extra bins near the steps.",
        "by": "waste_staff",
        "after_hours": 26
      },
      {
        "status": "resolved",
        "note": "Verified clean-up and new bin placement.",
        "by": "admin",
        "after_hours": 30
      }
    ],
    "supported_by": [
      "faculty"
    ]
  },
  {
    "key": "fallen-branch-garden-path",
    "reporter": "faculty",
    "title": "Fallen tree branch blocking garden path",
    "description": "A large dry branch fell across the walking path near the garden fountain during yesterday's wind. Visitors have to step onto the flower bed to pass.",
    "category": "green_space",
    "priority": "medium",
    "status": "pending",
    "location_id": "garden",
    "location_detail": "Near the central fountain",
    "photo": null,
    "age_hours": 90,
    "history": [
      {
        "status": "pending",
        "note": "",
        "by": "faculty",
        "after_hours": 0
      }
    ],
    "supported_by": [
      "student"
    ]
  },
  {
    "key": "overgrown-hedge-boys-hostel",
    "reporter": "student",
    "title": "Overgrown hedge blocking hostel footpath",
    "description": "The hedge along the path to the boys hostel mess has grown over the footpath. Students walking in the evening have to step onto the road.",
    "category": "green_space",
    "priority": "low",
    "status": "awaiting_verification",
    "assigned_to": "green_staff",
    "location_id": "boys_hostel",
    "location_detail": "Path to the mess entrance",
    "photo": null,
    "resolution_note": "Trimmed the overgrown hedge back from the footpath and cleared the cut branches from the mess entrance.",
    "age_hours": 70,
    "submitted_after_hours": 66,
    "history": [
      {
        "status": "pending",
        "note": "",
        "by": "student",
        "after_hours": 0
      },
      {
        "status": "in_progress",
        "note": "Assigned to Ramesh Naidu.",
        "by": "admin",
        "after_hours": 24
      },
      {
        "status": "awaiting_verification",
        "note": "Trimmed the overgrown hedge back from the footpath and cleared the cut branches from the mess entrance.",
        "by": "green_staff",
        "after_hours": 66
      }
    ],
    "supported_by": [
      "faculty"
    ]
  },
  {
    "key": "sapling-damaged-sports-ground",
    "reporter": "student",
    "title": "Sapling damaged near sports ground",
    "description": "A young sapling at the north edge of the football field was broken by a stray ball. The stem is split and the support stake has fallen over.",
    "category": "green_space",
    "priority": "low",
    "status": "resolved",
    "assigned_to": "green_staff",
    "location_id": "sports_ground",
    "location_detail": "North edge of the football field",
    "photo": "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
    "resolution_note": "Replaced the damaged sapling, added fresh soil and staked it with a protective guard.",
    "age_hours": 140,
    "submitted_after_hours": 42,
    "resolved_after_hours": 48,
    "verified_by": "admin",
    "history": [
      {
        "status": "pending",
        "note": "",
        "by": "student",
        "after_hours": 0
      },
      {
        "status": "in_progress",
        "note": "Assigned to Ramesh Naidu.",
        "by": "admin",
        "after_hours": 8
      },
      {
        "status": "awaiting_verification",
        "note": "Replaced the damaged sapling, added fresh soil and staked it with a protective guard.",
        "by": "green_staff",
        "after_hours": 42
      },
      {
        "status": "resolved",
        "note": "Verified sapling and guard installation.",
        "by": "admin",
        "after_hours": 48
      }
    ],
    "supported_by": [
      "faculty",
      "admin"
    ]
  },
  {
    "key": "broken-ceiling-fan-labs",
    "reporter": "faculty",
    "title": "Broken ceiling fan in chemistry lab",
    "description": "The ceiling fan above bench 3 in the chemistry lab does not rotate. The lab becomes very stuffy during afternoon practical sessions.",
    "category": "electricity",
    "priority": "medium",
    "status": "pending",
    "location_id": "labs",
    "location_detail": "Chemistry lab, bench 3",
    "photo": null,
    "age_hours": 100,
    "history": [
      {
        "status": "pending",
        "note": "",
        "by": "faculty",
        "after_hours": 0
      }
    ],
    "supported_by": [
      "student"
    ]
  },
  {
    "key": "damaged-notice-board-cse-block",
    "reporter": "student",
    "title": "Damaged notice board outside faculty room",
    "description": "The notice board outside the CSE faculty room has a cracked glass cover and loose pins. Papers keep falling off and the edges are sharp.",
    "category": "other",
    "priority": "low",
    "status": "pending",
    "location_id": "cse_block",
    "location_detail": "Outside the faculty room",
    "photo": null,
    "age_hours": 55,
    "history": [
      {
        "status": "pending",
        "note": "",
        "by": "student",
        "after_hours": 0
      }
    ],
    "supported_by": [
      "faculty"
    ]
  },
  {
    "key": "missing-first-aid-kit-labs",
    "reporter": "faculty",
    "title": "Missing first-aid kit in physics lab",
    "description": "The first-aid box in the physics lab store room is empty. Only an expired antiseptic bottle is inside, which is a safety risk during experiments.",
    "category": "other",
    "priority": "high",
    "status": "in_progress",
    "assigned_to": "maintenance_staff",
    "location_id": "labs",
    "location_detail": "Physics lab store room",
    "photo": null,
    "age_hours": 8,
    "history": [
      {
        "status": "pending",
        "note": "",
        "by": "faculty",
        "after_hours": 0
      },
      {
        "status": "in_progress",
        "note": "Assigned to Kiran Rao; replacement kit requested from the central store.",
        "by": "admin",
        "after_hours": 2
      }
    ],
    "supported_by": [
      "student",
      "admin"
    ]
  },
  {
    "key": "leaking-overhead-pipe-boys-hostel",
    "reporter": "student",
    "title": "Leaking overhead pipe in boys hostel",
    "description": "The overhead water pipe near the first-floor bathrooms leaks heavily whenever the tank is filled, wasting water and making the floor slippery.",
    "category": "water",
    "priority": "high",
    "status": "resolved",
    "assigned_to": "water_staff",
    "location_id": "boys_hostel",
    "location_detail": "First-floor bathroom corridor",
    "photo": null,
    "resolution_note": "Replaced the leaking overhead pipe joint and leak-tested it at full tank pressure.",
    "age_hours": 150,
    "submitted_after_hours": 90,
    "resolved_after_hours": 96,
    "verified_by": "admin",
    "history": [
      {
        "status": "pending",
        "note": "",
        "by": "student",
        "after_hours": 0
      },
      {
        "status": "in_progress",
        "note": "Assigned to Ravi Kumar; valve closed and plumber booked.",
        "by": "admin",
        "after_hours": 10
      },
      {
        "status": "awaiting_verification",
        "note": "Replaced the leaking overhead pipe joint and leak-tested it at full tank pressure.",
        "by": "water_staff",
        "after_hours": 90
      },
      {
        "status": "resolved",
        "note": "Verified joint replacement and leak test.",
        "by": "admin",
        "after_hours": 96
      }
    ],
    "supported_by": [
      "faculty",
      "admin"
    ]
  },
  {
    "key": "loose-railing-library-staircase",
    "reporter": "student",
    "title": "Loose railing on library staircase",
    "description": "A section of the metal railing on the library staircase between the first and second floors is loose and wobbles when held.",
    "category": "other",
    "priority": "medium",
    "status": "resolved",
    "assigned_to": "maintenance_staff",
    "location_id": "library",
    "location_detail": "Staircase between first and second floors",
    "photo": null,
    "resolution_note": "Welded the loose railing section, repainted the joints and secured all brackets.",
    "age_hours": 130,
    "submitted_after_hours": 64,
    "resolved_after_hours": 72,
    "verified_by": "admin",
    "history": [
      {
        "status": "pending",
        "note": "",
        "by": "student",
        "after_hours": 0
      },
      {
        "status": "in_progress",
        "note": "Assigned to Kiran Rao; area cordoned off and welder scheduled.",
        "by": "admin",
        "after_hours": 20
      },
      {
        "status": "awaiting_verification",
        "note": "Welded the loose railing section, repainted the joints and secured all brackets.",
        "by": "maintenance_staff",
        "after_hours": 64
      },
      {
        "status": "resolved",
        "note": "Verified railing strength and paint finish.",
        "by": "admin",
        "after_hours": 72
      }
    ],
    "supported_by": [
      "faculty"
    ]
  }
];

const SUGGESTIONS = [
  {
    id: 'water-1',
    category: 'water',
    title: 'Report leaks the moment you spot them',
    text: 'A dripping tap can waste several litres a day. Note the exact location and report it so maintenance can fix it quickly.',
    sdgs: [6, 12],
    reason: 'Fixing leaks cuts water waste and the energy used to pump and treat water.',
  },
  {
    id: 'water-2',
    category: 'water',
    title: 'Use refill stations instead of buying bottled water',
    text: 'Carry a reusable bottle and refill it at campus water stations. It reduces plastic waste and keeps water use visible.',
    sdgs: [6, 12],
    reason: null,
  },
  {
    id: 'water-3',
    category: 'water',
    title: 'Keep drains clear of litter and leaves',
    text: 'Drains blocked by litter or leaves overflow quickly after rain. Report blocked drains and put waste in the right bins.',
    sdgs: [6, 12],
    reason: 'Clear drains prevent local flooding and dirty water runoff.',
  },
  {
    id: 'electricity-1',
    category: 'electricity',
    title: 'Switch off lights and fans when a room is empty',
    text: 'Make the last person out check lights, fans and projectors. A simple habit cuts campus energy use every day.',
    sdgs: [7, 13],
    reason: 'Saving electricity reduces emissions from power generation.',
  },
  {
    id: 'electricity-2',
    category: 'electricity',
    title: 'Report flickering lights and sparking sockets immediately',
    text: 'Flickering lights, hot plugs and sparking sockets are fire risks. Keep clear and report them to maintenance right away.',
    sdgs: [7, 13],
    reason: 'Electrical faults are a leading cause of campus fires.',
  },
  {
    id: 'electricity-3',
    category: 'electricity',
    title: 'Use natural light during the day',
    text: 'Open curtains and switch off unnecessary lights when daylight is enough for the room.',
    sdgs: [7, 13],
    reason: null,
  },
  {
    id: 'waste-1',
    category: 'waste',
    title: 'Separate wet, dry and recyclable waste',
    text: 'Use the labelled bins in the canteen and hostels. Rinse and flatten bottles before recycling.',
    sdgs: [11, 12],
    reason: 'Segregated waste is much easier to recycle or compost.',
  },
  {
    id: 'waste-2',
    category: 'waste',
    title: 'Carry a reusable bottle, bag and lunch box',
    text: 'Single-use plastic is a big part of campus litter. A small kit in your bag prevents it at the source.',
    sdgs: [11, 12],
    reason: null,
  },
  {
    id: 'waste-3',
    category: 'waste',
    title: 'Organise a clean-up hour for your block',
    text: 'Pick a weekly slot for your class or hostel floor to clear litter around bins and shared spaces.',
    sdgs: [11, 12],
    reason: 'Regular clean-ups keep shared spaces usable and cut pest problems.',
  },
  {
    id: 'green_space-1',
    category: 'green_space',
    title: 'Adopt a garden bed with your class',
    text: 'Take responsibility for a small patch: water it, remove weeds and report damaged plants.',
    sdgs: [11, 13],
    reason: 'Caring for local green spaces cools campus and supports biodiversity.',
  },
  {
    id: 'green_space-2',
    category: 'green_space',
    title: 'Water plants early in the morning',
    text: 'Early watering loses less water to evaporation and gives roots time to absorb it.',
    sdgs: [11, 13],
    reason: 'Efficient watering saves treated water.',
  },
  {
    id: 'green_space-3',
    category: 'green_space',
    title: 'Protect young trees and saplings',
    text: 'Report damaged saplings and keep footpaths clear. Use stakes and guards where needed.',
    sdgs: [11, 13],
    reason: null,
  },
  {
    id: 'other-1',
    category: 'other',
    title: 'Report broken furniture and fixtures',
    text: 'Loose railings, broken benches and damaged boards can hurt someone. Report them with a clear location.',
    sdgs: [11],
    reason: 'Safe shared spaces are part of a sustainable campus.',
  },
  {
    id: 'other-2',
    category: 'other',
    title: 'Share a lift or cycle to campus',
    text: 'Team up with classmates for shared rides or cycle short distances to cut daily travel emissions.',
    sdgs: [11],
    reason: null,
  },
  {
    id: 'other-3',
    category: 'other',
    title: 'Keep emergency supplies in labs and hostels',
    text: 'Check that first-aid kits and fire extinguishers are present, stocked and in date.',
    sdgs: [11],
    reason: 'Preparedness protects people when accidents happen.',
  },
];

// ------------------------------------------------------------ helpers
function iso(ms) {
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function fail(status, code, detail) {
  throw new ApiError(status, code, detail);
}

function invalid(field, message) {
  fail(422, 'validation_error', `${field}: ${message}`);
}

function userNameForKey(key) {
  const user = SEED_USERS.find((u) => u.key === key);
  return user ? user.name : 'Campus user';
}

function buildSeedDb(epoch = 1, nowMs = Date.now()) {
  const users = SEED_USERS.map((user) => ({ ...user }));
  const userByKey = {};
  for (const user of users) {
    userByKey[user.key] = user;
  }

  const issues = ISSUE_SEEDS.map((seed, index) => {
    const createdAt = nowMs - seed.age_hours * HOUR;
    const resolvedAt =
      seed.status === 'resolved' ? createdAt + (seed.resolved_after_hours ?? 0) * HOUR : null;
    const submittedAt =
      seed.submitted_after_hours !== undefined && seed.submitted_after_hours !== null
        ? createdAt + seed.submitted_after_hours * HOUR
        : null;
    const history = seed.history.map((entry) => ({
      status: entry.status,
      note: entry.note || '',
      by_name: userNameForKey(entry.by),
      at: iso(createdAt + entry.after_hours * HOUR),
    }));
    const reporter = userByKey[seed.reporter];
    const assignee = seed.assigned_to ? userByKey[seed.assigned_to] : null;
    const verifier = seed.status === 'resolved' ? userByKey[seed.verified_by || 'admin'] : null;
    const supporters = (seed.supported_by || [])
      .map((key) => userByKey[key]?.id)
      .filter((id) => id !== undefined);
    const updatedMs = Math.max(
      createdAt,
      resolvedAt ?? 0,
      submittedAt ?? 0,
      ...history.map((entry) => Date.parse(entry.at))
    );
    return {
      id: index + 1,
      title: seed.title,
      description: seed.description,
      category: seed.category,
      priority: seed.priority,
      status: seed.status,
      location_id: seed.location_id,
      location_detail: seed.location_detail || '',
      reporter_id: reporter.id,
      assigned_to_id: assignee ? assignee.id : null,
      photo: seed.photo || null,
      resolution_note: seed.resolution_note || '',
      resolution_photo: seed.resolution_photo || null,
      submitted_at: submittedAt === null ? null : iso(submittedAt),
      verified_by_id: verifier ? verifier.id : null,
      support_user_ids: supporters,
      created_at: iso(createdAt),
      updated_at: iso(updatedMs),
      resolved_at: resolvedAt === null ? null : iso(resolvedAt),
      history,
    };
  });

  return {
    version: 3,
    token_epoch: epoch,
    next_user_id: Math.max(...users.map((u) => u.id)) + 1,
    next_issue_id: Math.max(...issues.map((i) => i.id)) + 1,
    users,
    issues,
  };
}

function isValidDb(db) {
  return Boolean(
    db &&
      typeof db === 'object' &&
      db.version === 3 &&
      Array.isArray(db.users) &&
      Array.isArray(db.issues) &&
      typeof db.token_epoch === 'number'
  );
}

let memoryDb = null;

function saveDb(db) {
  memoryDb = db;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
  } catch {
    // Storage unavailable: the in-memory copy still serves this session.
  }
}

function loadDb() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (isValidDb(parsed)) {
        memoryDb = parsed;
        return parsed;
      }
    }
  } catch {
    // Ignore corrupt or unavailable storage and rebuild below.
  }
  if (memoryDb && isValidDb(memoryDb)) return memoryDb;
  const seeded = buildSeedDb(1);
  saveDb(seeded);
  return seeded;
}

function publicUser(user) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    department: user.department || '',
    campus_id: user.campus_id || '',
  };
}

function makeToken(db, user) {
  const nonce = Math.random().toString(36).slice(2, 10);
  return `mock.${user.id}.${db.token_epoch}.${nonce}`;
}

function resolveUser(db, token) {
  if (typeof token !== 'string' || !token.startsWith('mock.')) {
    fail(401, 'unauthorized', 'Invalid or expired token');
  }
  const parts = token.split('.');
  const userId = Number(parts[1]);
  const epoch = Number(parts[2]);
  if (!Number.isInteger(userId) || epoch !== db.token_epoch) {
    fail(401, 'unauthorized', 'Invalid or expired token');
  }
  const user = db.users.find((u) => u.id === userId);
  if (!user) fail(401, 'unauthorized', 'Invalid or expired token');
  return user;
}

function requireAdmin(db, token) {
  const user = resolveUser(db, token);
  if (user.role !== 'admin') fail(403, 'forbidden', 'Admin access required');
  return user;
}

function requireStaff(db, token) {
  const user = resolveUser(db, token);
  if (user.role !== 'staff') fail(403, 'forbidden', 'Staff access required');
  return user;
}

function isOverdue(issue, nowMs = Date.now()) {
  if (issue.status === 'resolved') return false;
  const limit = (OVERDUE_HOURS[issue.priority] || 72) * HOUR;
  return nowMs - Date.parse(issue.created_at) > limit;
}

function serializeIssue(db, issue, viewerId) {
  const location = LOCATION_BY_ID.get(issue.location_id);
  const reporter = db.users.find((u) => u.id === issue.reporter_id);
  const assignee = issue.assigned_to_id
    ? db.users.find((u) => u.id === issue.assigned_to_id)
    : null;
  const verifier = issue.verified_by_id
    ? db.users.find((u) => u.id === issue.verified_by_id)
    : null;
  const dupCount = db.issues.filter((item) => item.duplicate_of_id === issue.id).length;
  return {
    id: issue.id,
    title: issue.title,
    description: issue.description,
    category: issue.category,
    priority: issue.priority,
    status: issue.status,
    location_id: issue.location_id,
    location_name: location ? location.name : issue.location_id,
    location_detail: issue.location_detail || '',
    sdgs: [...(SDGS_BY_CATEGORY[issue.category] || [])],
    reporter: reporter
      ? { id: reporter.id, name: reporter.name, role: reporter.role }
      : { id: 0, name: 'Unknown', role: 'student' },
    support_count: issue.support_user_ids.length,
    supported_by_me: viewerId !== null && viewerId !== undefined && issue.support_user_ids.includes(viewerId),
    has_photo: Boolean(issue.photo),
    report_count: 1 + dupCount,
    duplicate_reports_count: dupCount,
    assigned_to: assignee
      ? { id: assignee.id, name: assignee.name, department: assignee.department || '' }
      : null,
    resolution_note: issue.resolution_note || '',
    has_resolution_photo: Boolean(issue.resolution_photo),
    submitted_at: issue.submitted_at ?? null,
    verified_by: verifier ? { id: verifier.id, name: verifier.name } : null,
    overdue: isOverdue(issue),
    created_at: issue.created_at,
    updated_at: issue.updated_at,
    resolved_at: issue.resolved_at ?? null,
  };
}

function serializeDetail(db, issue, viewerId, { mergedDuplicate = false } = {}) {
  const duplicateReports = db.issues
    .filter((item) => item.duplicate_of_id === issue.id)
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at) || a.id - b.id)
    .map((item) => {
      const rep = db.users.find((u) => u.id === item.reporter_id);
      return {
        id: item.id,
        title: item.title,
        description: item.description,
        location_detail: item.location_detail || '',
        reporter_name: rep ? rep.name : 'Unknown',
        reporter_role: rep ? rep.role : 'student',
        has_photo: Boolean(item.photo),
        created_at: item.created_at,
      };
    });
  return {
    ...serializeIssue(db, issue, viewerId),
    photo: issue.photo ?? null,
    resolution_photo: issue.resolution_photo ?? null,
    history: issue.history.map((entry) => ({
      status: entry.status,
      note: entry.note || '',
      by_name: entry.by_name,
      at: entry.at,
    })),
    duplicate_reports: duplicateReports,
    merged_duplicate: mergedDuplicate,
  };
}

function findIssue(db, id) {
  const issueId = Number(id);
  if (!Number.isInteger(issueId) || issueId < 1) fail(404, 'not_found', 'Issue not found');
  const issue = db.issues.find((item) => item.id === issueId);
  if (!issue) fail(404, 'not_found', 'Issue not found');
  return issue;
}

function validateEmail(value, field = 'email') {
  if (typeof value !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())) {
    invalid(field, 'value is not a valid email address');
  }
  return value.trim().toLowerCase();
}

function validateString(value, field, { min = 0, max = Infinity, trim = true } = {}) {
  if (typeof value !== 'string') invalid(field, 'Input should be a valid string');
  const text = trim ? value.trim() : value;
  if (text.length < min) invalid(field, `String should have at least ${min} characters`);
  if (text.length > max) invalid(field, `String should have at most ${max} characters`);
  return text;
}

function validateEnum(value, field, allowed) {
  if (!allowed.includes(value)) {
    invalid(field, `Input should be one of: ${allowed.join(', ')}`);
  }
  return value;
}

function validateLocation(value, { optional = false } = {}) {
  if (value === null || value === undefined || value === '') {
    if (optional) return null;
    invalid('location_id', `Input should be one of: ${[...LOCATION_IDS].join(', ')}`);
  }
  if (!LOCATION_IDS.has(value)) {
    invalid('location_id', `Input should be one of: ${[...LOCATION_IDS].join(', ')}`);
  }
  return value;
}

function validatePhoto(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string') invalid('photo', 'photo must be a jpeg, png or webp base64 data URL');
  if (value.length > 2_000_000) invalid('photo', 'photo must be at most 2,000,000 characters');
  const match = PHOTO_PREFIX_RE.exec(value);
  if (!match) invalid('photo', 'photo must be a jpeg, png or webp base64 data URL');
  const payload = value.slice(match[0].length);
  if (!payload) invalid('photo', 'photo data URL has no image data');
  if (!BASE64_RE.test(payload) || payload.length % 4 !== 0) {
    invalid('photo', 'photo data URL is not valid base64');
  }
  return value;
}

// Deterministic triage rules (same spirit as the backend fallback).
const CATEGORY_KEYWORDS = [
  {
    category: 'water',
    words: ['water', 'leak', 'leaking', 'tap', 'pipe', 'drain', 'washroom', 'restroom', 'cooler', 'tank', 'flood', 'drip', 'dripping', 'basin', 'overflowing'],
  },
  {
    category: 'electricity',
    words: ['light', 'lights', 'lamp', 'fan', 'socket', 'plug', 'wire', 'wires', 'electric', 'electrical', 'power', 'bulb', 'tube', 'switch', 'spark', 'sparking', 'outage'],
  },
  {
    category: 'waste',
    words: ['waste', 'garbage', 'trash', 'litter', 'bin', 'bins', 'dustbin', 'dump', 'dumped', 'plastic', 'compost', 'overflowing'],
  },
  {
    category: 'green_space',
    words: ['tree', 'plant', 'plants', 'garden', 'sapling', 'hedge', 'branch', 'grass', 'lawn', 'leaves', 'flower'],
  },
];

const HIGH_PRIORITY_WORDS = ['spark', 'sparking', 'exposed', 'fire', 'danger', 'dangerous', 'unsafe', 'injury', 'shock', 'smoke', 'flood', 'emergency', 'hazard', 'burnt'];
const MEDIUM_PRIORITY_WORDS = ['leak', 'leaking', 'drip', 'dripping', 'broken', 'blocked', 'flicker', 'flickering', 'overflow', 'overflowing', 'smell', 'stuffy', 'damaged', 'waste', 'garbage', 'litter', 'running', 'continuous', 'continuously'];

function inferCategory(title, description) {
  const full = `${title} ${description}`.toLowerCase();
  const titleLower = title.toLowerCase();
  let best = 'other';
  let bestScore = 0;
  for (const rule of CATEGORY_KEYWORDS) {
    let score = 0;
    for (const word of rule.words) {
      if (titleLower.includes(word)) score += 2;
      if (full.includes(word)) score += 1;
    }
    if (score > bestScore) {
      bestScore = score;
      best = rule.category;
    }
  }
  return best;
}

function inferPriority(title, description) {
  const full = `${title} ${description}`.toLowerCase();
  if (HIGH_PRIORITY_WORDS.some((word) => full.includes(word))) return 'high';
  if (MEDIUM_PRIORITY_WORDS.some((word) => full.includes(word))) return 'medium';
  return 'low';
}

// ----------------------------------------------------------- endpoints
export function health() {
  return { status: 'ok' };
}

export function getMeta() {
  return JSON.parse(JSON.stringify(META));
}

export function register(payload = {}) {
  const db = loadDb();
  const name = validateString(payload.name, 'name', { min: 1, max: 80 });
  const email = validateEmail(payload.email);
  const password = validateString(payload.password, 'password', { min: 8, max: 128, trim: false });
  const role = validateEnum(payload.role, 'role', ROLE_IDS);

  const allowedDomains = META.allowed_email_domains || [];
  if (allowedDomains.length) {
    const domain = email.split('@').pop().toLowerCase();
    if (!allowedDomains.includes(domain)) {
      fail(
        422,
        'validation_error',
        `Use an official college email address (${allowedDomains.join(', ')})`
      );
    }
  }

  let campusId = '';
  if (payload.campus_id !== undefined && payload.campus_id !== null) {
    campusId = String(payload.campus_id).trim().toUpperCase();
  }
  if (role === 'student' || role === 'faculty') {
    if (!campusId) invalid('campus_id', `campus_id is required when role is ${role}`);
  }
  if (campusId && !CAMPUS_ID_RE.test(campusId)) {
    invalid('campus_id', 'campus_id must be 4-24 characters using letters, numbers, / or -');
  }
  if (campusId && db.users.some((user) => (user.campus_id || '') === campusId)) {
    fail(409, 'conflict', 'This Roll Number / College ID is already registered');
  }

  if (role === 'admin' || role === 'staff') {
    const adminCode = typeof payload.admin_code === 'string' ? payload.admin_code.trim() : '';
    if (!adminCode) invalid('admin_code', `admin_code is required when role is ${role}`);
  }

  let department = '';
  if (role === 'staff') {
    if (payload.department === null || payload.department === undefined || payload.department === '') {
      invalid('department', 'department is required when role is staff');
    }
    department = validateEnum(payload.department, 'department', CATEGORY_IDS);
  }

  if (db.users.some((user) => user.email === email)) {
    fail(409, 'conflict', 'Email is already registered');
  }

  const user = {
    id: db.next_user_id,
    name,
    email,
    password,
    role,
    department,
    campus_id: campusId,
  };
  db.next_user_id += 1;
  db.users.push(user);
  saveDb(db);
  return { token: makeToken(db, user), user: publicUser(user) };
}

export function login(payload = {}) {
  const db = loadDb();
  const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
  const password = typeof payload.password === 'string' ? payload.password : '';
  if (!email || !password) {
    invalid(!email ? 'email' : 'password', 'field required');
  }
  const user = db.users.find((item) => item.email === email);
  if (!user || user.password !== password) {
    fail(401, 'unauthorized', 'Invalid email or password');
  }
  return { token: makeToken(db, user), user: publicUser(user) };
}

const RESET_TTL_MINUTES = 10;
const RESET_MAX_ATTEMPTS = 5;
const FORGOT_MSG = 'If an account exists for that email, a 6-digit reset code has been issued.';

export function forgotPassword(payload = {}) {
  const db = loadDb();
  const email = validateEmail(payload.email);
  const user = db.users.find((item) => item.email === email);
  if (!user) {
    return {
      message: FORGOT_MSG,
      expires_in_minutes: RESET_TTL_MINUTES,
      preview_code: null,
      delivery: 'suppressed',
    };
  }
  const code = String(Math.floor(Math.random() * 1_000_000)).padStart(6, '0');
  if (!Array.isArray(db.password_resets)) db.password_resets = [];
  const now = Date.now();
  for (const row of db.password_resets) {
    if (row.user_id === user.id && !row.used_at) row.used_at = iso(now);
  }
  db.password_resets.push({
    user_id: user.id,
    code,
    expires_at: now + RESET_TTL_MINUTES * 60 * 1000,
    attempts: 0,
    used_at: null,
  });
  saveDb(db);
  if (user.role === 'admin') {
    return {
      message: FORGOT_MSG,
      expires_in_minutes: RESET_TTL_MINUTES,
      preview_code: null,
      delivery: 'suppressed',
    };
  }
  return {
    message: FORGOT_MSG,
    expires_in_minutes: RESET_TTL_MINUTES,
    preview_code: code,
    delivery: 'demo_preview',
  };
}

export function resetPassword(payload = {}) {
  const db = loadDb();
  const email = validateEmail(payload.email);
  const code = typeof payload.code === 'string' ? payload.code.trim() : '';
  if (!/^\d{6}$/.test(code)) {
    invalid('code', 'String should match pattern ^\\d{6}$');
  }
  const newPassword = validateString(payload.new_password, 'new_password', {
    min: 8,
    max: 128,
    trim: false,
  });
  if (!newPassword.trim()) {
    invalid('new_password', 'password cannot be only spaces');
  }
  const user = db.users.find((item) => item.email === email);
  const list = Array.isArray(db.password_resets) ? db.password_resets : [];
  const entry = user
    ? [...list].reverse().find((row) => row.user_id === user.id && !row.used_at)
    : null;
  const now = Date.now();
  if (!user || !entry || entry.attempts >= RESET_MAX_ATTEMPTS || now > entry.expires_at) {
    if (entry && !entry.used_at) {
      entry.used_at = iso(now);
      saveDb(db);
    }
    fail(400, 'bad_request', 'Invalid or expired reset code');
  }
  if (entry.code !== code) {
    entry.attempts += 1;
    if (entry.attempts >= RESET_MAX_ATTEMPTS) entry.used_at = iso(now);
    saveDb(db);
    fail(400, 'bad_request', 'Invalid or expired reset code');
  }
  user.password = newPassword;
  db.token_epoch = (db.token_epoch || 1) + 1;
  for (const row of list) {
    if (row.user_id === user.id && !row.used_at) row.used_at = iso(now);
  }
  saveDb(db);
  return { message: 'Password updated. Please sign in with your new password.' };
}

export function getMe(token) {
  const db = loadDb();
  const user = resolveUser(db, token);
  return publicUser(user);
}

export function analyzeIssue(token, payload = {}) {
  const db = loadDb();
  const viewer = resolveUser(db, token);
  const title = validateString(payload.title, 'title', { min: 3, max: 120 });
  const description = validateString(payload.description, 'description', { min: 5, max: 1000 });
  const locationId = validateLocation(payload.location_id, { optional: true });

  const category = inferCategory(title, description);
  const priority = inferPriority(title, description);
  const sdgs = [...SDGS_BY_CATEGORY[category]];

  const similar = db.issues
    .filter((issue) => !issue.duplicate_of_id && issue.status !== 'resolved' && issue.category === category)
    .sort((a, b) => {
      if (b.support_user_ids.length !== a.support_user_ids.length) {
        return b.support_user_ids.length - a.support_user_ids.length;
      }
      return Date.parse(b.created_at) - Date.parse(a.created_at);
    })
    .slice(0, 3)
    .map((issue) => ({
      id: issue.id,
      title: issue.title,
      status: issue.status,
      support_count: issue.support_user_ids.length,
      location_name: LOCATION_BY_ID.get(issue.location_id)?.name || issue.location_id,
    }));

  let reason = `Matched ${category.replace('_', ' ')} keywords in the title and description.`;
  if (locationId) {
    const place = LOCATION_BY_ID.get(locationId);
    if (place) reason += ` Location noted: ${place.name}.`;
  }
  void viewer;
  return {
    category,
    priority,
    sdgs,
    reason,
    source: 'rules',
    similar,
  };
}

export function createIssue(token, payload = {}) {
  const db = loadDb();
  const user = resolveUser(db, token);
  const title = validateString(payload.title, 'title', { min: 5, max: 120 });
  const description = validateString(payload.description, 'description', { min: 10, max: 1000 });
  const locationId = validateLocation(payload.location_id);
  const locationDetail =
    payload.location_detail === null || payload.location_detail === undefined
      ? ''
      : validateString(payload.location_detail, 'location_detail', { min: 0, max: 120 });

  const category =
    payload.category === null || payload.category === undefined || payload.category === ''
      ? inferCategory(title, description)
      : validateEnum(payload.category, 'category', CATEGORY_IDS);
  const priority =
    payload.priority === null || payload.priority === undefined || payload.priority === ''
      ? inferPriority(title, description)
      : validateEnum(payload.priority, 'priority', PRIORITY_IDS);
  const photo = validatePhoto(payload.photo);

  const nowIso = iso(Date.now());
  const issue = {
    id: db.next_issue_id,
    title,
    description,
    category,
    priority,
    status: 'pending',
    location_id: locationId,
    location_detail: locationDetail,
    reporter_id: user.id,
    assigned_to_id: null,
    photo,
    resolution_note: '',
    resolution_photo: null,
    submitted_at: null,
    verified_by_id: null,
    support_user_ids: [],
    created_at: nowIso,
    updated_at: nowIso,
    resolved_at: null,
    history: [{ status: 'pending', note: '', by_name: user.name, at: nowIso }],
  };
  db.next_issue_id += 1;
  db.issues.unshift(issue);
  saveDb(db);
  return serializeDetail(db, issue, user.id);
}

export function listIssues(token, params = {}) {
  const db = loadDb();
  const user = resolveUser(db, token);

  const category = params.category || null;
  const locationId = params.location_id || null;
  const status = params.status || null;
  const q = params.q === null || params.q === undefined ? '' : String(params.q).trim();
  const mine = params.mine === true;
  const assignedToMe = params.assigned_to_me === true;
  const sort = params.sort === 'priority' ? 'priority' : 'newest';

  if (category) validateEnum(category, 'category', CATEGORY_IDS);
  if (locationId) validateLocation(locationId);
  if (status) validateEnum(status, 'status', STATUS_IDS);
  if (q.length > 200) invalid('q', 'String should have at most 200 characters');

  let page = 1;
  if (params.page !== null && params.page !== undefined && params.page !== '') {
    page = Number(params.page);
    if (!Number.isInteger(page) || page < 1) invalid('page', 'Input should be greater than or equal to 1');
  }
  let pageSize = 20;
  if (params.page_size !== null && params.page_size !== undefined && params.page_size !== '') {
    pageSize = Number(params.page_size);
    if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 50) {
      invalid('page_size', 'Input should be between 1 and 50');
    }
  }

  const needle = q.toLowerCase();
  let items = db.issues.filter((issue) => {
    if (issue.duplicate_of_id) return false;
    if (category && issue.category !== category) return false;
    if (locationId && issue.location_id !== locationId) return false;
    if (status && issue.status !== status) return false;
    if (
      mine &&
      issue.reporter_id !== user.id &&
      !db.issues.some((d) => d.duplicate_of_id === issue.id && d.reporter_id === user.id)
    ) {
      return false;
    }
    if (assignedToMe && issue.assigned_to_id !== user.id) return false;
    if (needle) {
      const haystack = `${issue.title} ${issue.description} ${issue.location_detail || ''}`.toLowerCase();
      if (!haystack.includes(needle)) return false;
    }
    return true;
  });

  items = items.slice().sort((a, b) => {
    if (sort === 'priority') {
      const overdueDiff = Number(isOverdue(b)) - Number(isOverdue(a));
      if (overdueDiff !== 0) return overdueDiff;
      const rankDiff = (PRIORITY_RANK[b.priority] || 0) - (PRIORITY_RANK[a.priority] || 0);
      if (rankDiff !== 0) return rankDiff;
    }
    const timeDiff = Date.parse(b.created_at) - Date.parse(a.created_at);
    if (timeDiff !== 0) return timeDiff;
    return b.id - a.id;
  });

  const total = items.length;
  const start = (page - 1) * pageSize;
  const pageItems = items.slice(start, start + pageSize).map((issue) => serializeIssue(db, issue, user.id));

  return { items: pageItems, total, page, page_size: pageSize };
}

export function getIssue(token, id) {
  const db = loadDb();
  const user = resolveUser(db, token);
  const raw = findIssue(db, id);
  const canonical = raw.duplicate_of_id ? findIssue(db, raw.duplicate_of_id) : raw;
  return serializeDetail(db, canonical, user.id);
}

export function updateIssue(token, id, patch = {}) {
  const db = loadDb();
  const admin = requireAdmin(db, token);
  const issue = findIssue(db, id);

  const allowed = ['status', 'category', 'priority', 'note', 'assigned_to_id'];
  const provided = allowed.filter((key) => Object.prototype.hasOwnProperty.call(patch || {}, key));
  if (provided.length === 0) {
    fail(
      422,
      'validation_error',
      'at least one of status, category, priority, note, assigned_to_id is required'
    );
  }
  for (const key of provided) {
    if (patch[key] === null || patch[key] === undefined) {
      invalid(key, `${key} must not be null`);
    }
  }

  const requestedStatus = provided.includes('status')
    ? validateEnum(patch.status, 'status', STATUS_IDS)
    : null;
  if (requestedStatus === 'resolved' && issue.status !== 'awaiting_verification') {
    fail(
      409,
      'conflict',
      'Issue must be assigned to staff and submitted for verification before resolving'
    );
  }

  const oldStatus = issue.status;
  const oldAssignedId = issue.assigned_to_id ?? null;
  let nextAssignedId = oldAssignedId;
  let assigneeName = null;
  let assignmentChanged = false;
  if (provided.includes('assigned_to_id')) {
    const targetId = Number(patch.assigned_to_id);
    if (!Number.isInteger(targetId) || targetId < 1) {
      invalid('assigned_to_id', 'Input should be a valid integer greater than or equal to 1');
    }
    const target = db.users.find((u) => u.id === targetId);
    if (!target) fail(404, 'not_found', 'Staff member not found');
    if (target.role !== 'staff') {
      invalid('assigned_to_id', 'assigned_to_id must reference a staff user');
    }
    nextAssignedId = target.id;
    assigneeName = target.name;
    assignmentChanged = nextAssignedId !== oldAssignedId;
  }

  let nextStatus = requestedStatus;
  if (!nextStatus) {
    nextStatus = assignmentChanged && oldStatus === 'pending' ? 'in_progress' : oldStatus;
  }
  const nextCategory = provided.includes('category')
    ? validateEnum(patch.category, 'category', CATEGORY_IDS)
    : issue.category;
  const nextPriority = provided.includes('priority')
    ? validateEnum(patch.priority, 'priority', PRIORITY_IDS)
    : issue.priority;
  const note = provided.includes('note')
    ? validateString(patch.note, 'note', { min: 0, max: 500 })
    : '';

  const nowMs = Date.now();
  const nowIso = iso(nowMs);
  const statusChanged = nextStatus !== oldStatus;
  const categoryChanged = nextCategory !== issue.category;
  const priorityChanged = nextPriority !== issue.priority;
  const valueChanged = statusChanged || categoryChanged || priorityChanged || assignmentChanged;

  issue.assigned_to_id = nextAssignedId;
  issue.status = nextStatus;
  issue.category = nextCategory;
  issue.priority = nextPriority;
  if (nextStatus === 'resolved') {
    if (!issue.resolved_at) issue.resolved_at = nowIso;
    issue.verified_by_id = issue.verified_by_id || admin.id;
  } else {
    issue.resolved_at = null;
    issue.verified_by_id = null;
  }
  if (valueChanged) issue.updated_at = nowIso;

  const events = [];
  if (assignmentChanged) {
    events.push({
      status: nextStatus,
      note: `${oldAssignedId === null ? 'Assigned to' : 'Reassigned to'} ${assigneeName}`,
      by_name: admin.name,
      at: nowIso,
    });
    if (note) {
      events.push({ status: nextStatus, note, by_name: admin.name, at: nowIso });
    }
  } else if (statusChanged) {
    events.push({ status: nextStatus, note, by_name: admin.name, at: nowIso });
  } else if (note) {
    events.push({ status: nextStatus, note, by_name: admin.name, at: nowIso });
  }
  issue.history.push(...events);
  saveDb(db);
  return serializeDetail(db, issue, admin.id);
}

export function supportIssue(token, id) {
  const db = loadDb();
  const user = resolveUser(db, token);
  const issue = findIssue(db, id);

  if (issue.status === 'resolved') {
    fail(409, 'conflict', 'Resolved issues cannot be supported');
  }
  if (issue.reporter_id === user.id) {
    fail(409, 'conflict', 'You cannot support your own issue');
  }
  if (!issue.support_user_ids.includes(user.id)) {
    issue.support_user_ids.push(user.id);
    saveDb(db);
  }
  return { support_count: issue.support_user_ids.length, supported_by_me: true };
}

export function listStaff(token) {
  const db = loadDb();
  requireAdmin(db, token);
  return {
    items: db.users
      .filter((user) => user.role === 'staff')
      .sort((a, b) => a.id - b.id)
      .map(publicUser),
  };
}

export function submitResolution(token, id, payload = {}) {
  const db = loadDb();
  const staff = requireStaff(db, token);
  const issue = findIssue(db, id);
  if (issue.assigned_to_id !== staff.id) {
    fail(403, 'forbidden', 'Only the assigned staff member can submit a resolution');
  }
  if (issue.status !== 'in_progress') {
    fail(409, 'conflict', 'Issue must be in progress to submit a resolution');
  }
  const note = validateString(payload.note, 'note', { min: 5, max: 500 });
  const photo = validatePhoto(payload.photo);
  const nowIso = iso(Date.now());
  issue.status = 'awaiting_verification';
  issue.resolution_note = note;
  issue.resolution_photo = photo;
  issue.submitted_at = nowIso;
  issue.updated_at = nowIso;
  issue.history.push({
    status: 'awaiting_verification',
    note,
    by_name: staff.name,
    at: nowIso,
  });
  saveDb(db);
  return serializeDetail(db, issue, staff.id);
}

export function verifyIssue(token, id, payload = {}) {
  const db = loadDb();
  const admin = requireAdmin(db, token);
  const issue = findIssue(db, id);
  if (issue.status !== 'awaiting_verification') {
    fail(409, 'conflict', 'Issue is not awaiting verification');
  }
  if (typeof payload.approved !== 'boolean') {
    invalid('approved', 'Input should be a valid boolean');
  }
  const note =
    payload.note === undefined || payload.note === null
      ? ''
      : validateString(payload.note, 'note', { min: 0, max: 500 });
  const nowIso = iso(Date.now());
  if (payload.approved) {
    issue.status = 'resolved';
    issue.resolved_at = nowIso;
    issue.verified_by_id = admin.id;
    issue.updated_at = nowIso;
    issue.history.push({
      status: 'resolved',
      note,
      by_name: admin.name,
      at: nowIso,
    });
  } else {
    issue.status = 'in_progress';
    issue.submitted_at = null;
    issue.updated_at = nowIso;
    issue.history.push({
      status: 'in_progress',
      note: note || 'Sent back for rework',
      by_name: admin.name,
      at: nowIso,
    });
  }
  saveDb(db);
  return serializeDetail(db, issue, admin.id);
}

export function getAnalyticsSummary() {
  const db = loadDb();
  const nowMs = Date.now();
  const totals = {
    total: 0,
    pending: 0,
    in_progress: 0,
    awaiting_verification: 0,
    resolved: 0,
    overdue: 0,
    duplicate_reports_merged: 0,
    total_submissions: 0,
  };
  const categoryCounts = {};
  for (const category of CATEGORY_IDS) {
    categoryCounts[category] = {
      category,
      total: 0,
      pending: 0,
      in_progress: 0,
      awaiting_verification: 0,
      resolved: 0,
    };
  }
  const locationCounts = {};
  for (const location of META.locations) {
    locationCounts[location.id] = {
      location_id: location.id,
      location_name: location.name,
      total: 0,
      open: 0,
    };
  }
  const sdgIds = [...new Set(Object.values(SDGS_BY_CATEGORY).flat())].sort((a, b) => a - b);
  const sdgCounts = {};
  for (const sdg of sdgIds) sdgCounts[sdg] = { sdg, total: 0, resolved: 0 };

  const trendDays = [];
  for (let offset = 6; offset >= 0; offset -= 1) {
    const day = iso(Date.now() - offset * DAY).slice(0, 10);
    trendDays.push(day);
  }
  const reportedByDay = Object.fromEntries(trendDays.map((day) => [day, 0]));
  const resolvedByDay = Object.fromEntries(trendDays.map((day) => [day, 0]));
  const resolutionHours = [];
  const resolvedByCategory = Object.fromEntries(CATEGORY_IDS.map((c) => [c, 0]));

  for (const issue of db.issues) {
    if (issue.duplicate_of_id) {
      totals.duplicate_reports_merged += 1;
      continue;
    }
    totals.total += 1;
    totals[issue.status] += 1;
    if (isOverdue(issue, nowMs)) totals.overdue += 1;

    const cat = categoryCounts[issue.category];
    if (cat) {
      cat.total += 1;
      cat[issue.status] += 1;
    }
    const loc = locationCounts[issue.location_id];
    if (loc) {
      loc.total += 1;
      if (issue.status !== 'resolved') loc.open += 1;
    }
    for (const sdg of SDGS_BY_CATEGORY[issue.category] || []) {
      sdgCounts[sdg].total += 1;
      if (issue.status === 'resolved') sdgCounts[sdg].resolved += 1;
    }
    const createdDay = String(issue.created_at).slice(0, 10);
    if (createdDay in reportedByDay) reportedByDay[createdDay] += 1;
    if (issue.resolved_at) {
      const resolvedMs = Date.parse(issue.resolved_at);
      const createdMs = Date.parse(issue.created_at);
      resolutionHours.push((resolvedMs - createdMs) / HOUR);
      const resolvedDay = String(issue.resolved_at).slice(0, 10);
      if (resolvedDay in resolvedByDay) resolvedByDay[resolvedDay] += 1;
    }
    if (issue.status === 'resolved') resolvedByCategory[issue.category] += 1;
  }

  totals.total_submissions = totals.total + totals.duplicate_reports_merged;
  const resolutionRate = totals.total ? Math.round((totals.resolved / totals.total) * 1000) / 10 : 0;
  const avgResolutionHours = resolutionHours.length
    ? Math.round((resolutionHours.reduce((sum, value) => sum + value, 0) / resolutionHours.length) * 10) / 10
    : null;

  const byCategory = CATEGORY_IDS.map((category) => ({ ...categoryCounts[category] }));
  const byLocation = META.locations.map((location) => ({ ...locationCounts[location.id] }));
  const bySdg = sdgIds.map((sdg) => ({ ...sdgCounts[sdg] }));
  const trend = trendDays.map((date) => ({ date, reported: reportedByDay[date], resolved: resolvedByDay[date] }));

  const impact = {
    water_litres_per_day: resolvedByCategory.water * IMPACT_WATER_LITRES_PER_DAY,
    energy_kwh_per_day: resolvedByCategory.electricity * IMPACT_ENERGY_KWH_PER_DAY,
    waste_resolved_count: resolvedByCategory.waste,
    assumptions: [...IMPACT_ASSUMPTIONS],
  };

  const plural = (count, word) => (count === 1 ? word : `${word}s`);
  const insights = [];
  if (totals.total === 0) {
    insights.push('No issues have been reported yet. Report a sustainability issue to start tracking campus impact.');
  } else {
    const topLocation = byLocation.reduce((best, item) => (item.open > best.open ? item : best), byLocation[0]);
    if (topLocation.open > 0) {
      insights.push(`${topLocation.location_name} is the top open hotspot with ${topLocation.open} open ${plural(topLocation.open, 'issue')}.`);
    } else {
      insights.push('There are no open issues across campus right now.');
    }
    const categoryOpen = (item) =>
      item.pending + item.in_progress + item.awaiting_verification;
    const topCategory = byCategory.reduce(
      (best, item) => (categoryOpen(item) > categoryOpen(best) ? item : best),
      byCategory[0]
    );
    const topOpen = categoryOpen(topCategory);
    if (topOpen > 0) {
      const label = META.categories.find((c) => c.id === topCategory.category)?.label || topCategory.category;
      insights.push(`${label} is the top open category with ${topOpen} open ${plural(topOpen, 'issue')}.`);
    } else {
      insights.push('No category currently has open issues.');
    }
    if (totals.overdue > 0) {
      insights.push(`${totals.overdue} open ${plural(totals.overdue, 'issue')} ${totals.overdue === 1 ? 'is' : 'are'} overdue.`);
    } else {
      insights.push('No issues are overdue.');
    }
    insights.push(`${totals.resolved} of ${totals.total} issues resolved (${resolutionRate}% resolution rate).`);
    if (avgResolutionHours !== null) {
      insights.push(`Average resolution time is ${avgResolutionHours} hours.`);
    }
  }

  return {
    totals,
    resolution_rate: resolutionRate,
    avg_resolution_hours: avgResolutionHours,
    by_category: byCategory,
    by_location: byLocation,
    by_sdg: bySdg,
    trend,
    impact,
    insights,
  };
}

export function getSuggestions(category) {
  if (category !== null && category !== undefined && category !== '') {
    validateEnum(category, 'category', CATEGORY_IDS);
  }
  const items = SUGGESTIONS.filter((item) => !category || item.category === category).map((item) => ({
    ...item,
    sdgs: [...item.sdgs],
  }));
  return { items };
}

export function resetDemo(token) {
  const db = loadDb();
  requireAdmin(db, token);
  const nextEpoch = (db.token_epoch || 1) + 1;
  saveDb(buildSeedDb(nextEpoch));
  return { status: 'reset' };
}

export function clearMockData() {
  memoryDb = null;
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
}
