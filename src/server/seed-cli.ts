import { seedCatalogue } from "./seed.ts";

const result = seedCatalogue(process.argv.includes("--force"));
console.log(`Seeded ${result.restaurants} restaurants and ${result.dishes} dishes.`);
