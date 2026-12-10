import { pgTable, serial, text, timestamp, integer, numeric, index } from "drizzle-orm/pg-core";

export const users = pgTable("users", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  createdAt: timestamp("created_at").defaultNow(),
});

export const products = pgTable(
  "products",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id").notNull().references(() => users.id),
    name: text("name").notNull(),
    price: numeric("price", { precision: 10, scale: 2, mode: "number" }).notNull(),
    createdAt: timestamp("created_at").defaultNow(),
  },
  (table) => [index("idx_products_user").on(table.userId)]
);

// NOTE: 'tasks' template ka leftover hai, baad mein hata denge
export const tasks = pgTable("tasks", {
  id: serial("id").primaryKey(),
  title: text("title").notNull(),
  userId: integer("user_id").references(() => users.id),
  createdAt: timestamp("created_at").defaultNow(),
});