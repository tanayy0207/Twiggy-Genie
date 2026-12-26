import fs from "node:fs";
import path from "node:path";
import { datasetDir, getDb } from "./db.ts";
import type { Allergen, Dish, Restaurant } from "./types.ts";

interface RestaurantJson {
  id: string;
  name: string;
  city: Restaurant["city"];
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

interface DishJson {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: Dish["veg_type"];
  jain_friendly: boolean;
  spice_level: number;
  allergens: Allergen[];
  price: number;
  prep_minutes: number;
  rating: number;
}

export function seedCatalogue(force = false): { restaurants: number; dishes: number } {
  const db = getDb();
  const existing = db.prepare("SELECT COUNT(*) AS n FROM restaurants").get() as { n: number };
  if (existing.n > 0 && !force) {
    const dishes = db.prepare("SELECT COUNT(*) AS n FROM dishes").get() as { n: number };
    return { restaurants: existing.n, dishes: dishes.n };
  }

  const restaurants = JSON.parse(
    fs.readFileSync(path.join(datasetDir(), "restaurants.json"), "utf8"),
  ) as RestaurantJson[];
  const dishes = JSON.parse(
    fs.readFileSync(path.join(datasetDir(), "dishes.json"), "utf8"),
  ) as DishJson[];

  db.exec("BEGIN");
  try {
    if (force) {
      db.exec(`
        DELETE FROM order_events;
        DELETE FROM order_items;
        DELETE FROM orders;
        DELETE FROM confirmations;
        DELETE FROM cart_items;
        DELETE FROM carts;
        DELETE FROM dishes;
        DELETE FROM restaurants;
      `);
    }
    const insertRestaurant = db.prepare(`
      INSERT INTO restaurants (id, name, city, cuisine, description, lat, lng, rating, open_hours, is_open, price_band)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertDish = db.prepare(`
      INSERT INTO dishes (id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price, prep_minutes, rating)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const restaurant of restaurants) {
      insertRestaurant.run(
        restaurant.id,
        restaurant.name,
        restaurant.city,
        restaurant.cuisine,
        restaurant.description,
        restaurant.lat,
        restaurant.lng,
        restaurant.rating,
        restaurant.open_hours,
        restaurant.is_open ? 1 : 0,
        restaurant.price_band,
      );
    }
    for (const dish of dishes) {
      insertDish.run(
        dish.id,
        dish.restaurant_id,
        dish.name,
        dish.veg_type,
        dish.jain_friendly ? 1 : 0,
        dish.spice_level,
        JSON.stringify(dish.allergens ?? []),
        dish.price,
        dish.prep_minutes,
        dish.rating,
      );
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }

  return { restaurants: restaurants.length, dishes: dishes.length };
}
