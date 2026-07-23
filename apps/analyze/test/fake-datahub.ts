/**
 * A fake DataHubClient seeded with REAL data captured from the live
 * showcase-ecommerce datapack (see fixtures/DISCOVERY.md). This lets the
 * analyzer be tested offline against the actual lineage + stored SQL of the
 * C1 flagship rename, without hitting a running GMS.
 */
import type { DataHubClient, LineageNode, SchemaField, ViewLogic } from "../src/datahub.ts";
import { isSchemaFieldUrn } from "../src/datahub.ts";

const P = "b2fd91."; // datapack namespace prefix

export const URNS = {
  ordersSnow: `urn:li:dataset:(urn:li:dataPlatform:snowflake,${P}order_entry_db.order_entry.orders,PROD)`,
  orderItemsSnow: `urn:li:dataset:(urn:li:dataPlatform:snowflake,${P}order_entry_db.order_entry.order_items,PROD)`,
  orderDetailsSnow: `urn:li:dataset:(urn:li:dataPlatform:snowflake,${P}order_entry_db.analytics.order_details,PROD)`,
  orderDetailsDbt: `urn:li:dataset:(urn:li:dataPlatform:dbt,${P}order_entry_db.analytics.order_details,PROD)`,
  tableauOrderMode: `urn:li:dataset:(urn:li:dataPlatform:tableau,${P}37fcfb15-34ae-973a-5ae3-cf63691d48e3,PROD)`,
  tableauPromotions: `urn:li:dataset:(urn:li:dataPlatform:tableau,${P}8bfe7483-1c9a-a0e1-ec84-57207dd37a15,PROD)`,
  tableauTopCategory: `urn:li:dataset:(urn:li:dataPlatform:tableau,${P}4a3af1dd-fd0c-7077-d5fd-aa2fdf87cb23,PROD)`,
  powerbiOrderDetails: `urn:li:dataset:(urn:li:dataPlatform:powerbi,${P}datahub_order_entries.ORDER_DETAILS,PROD)`,
};

// Real Tableau Custom SQL bodies from viewProperties.logic (discovery step).
const SQL_ORDER_MODE = `SELECT
    order_mode,
    COUNT(DISTINCT order_id) as order_count,
    SUM(order_total) as total_revenue,
    AVG(order_total) as average_order_value
FROM order_entry_db.analytics.order_details
GROUP BY order_mode
ORDER BY total_revenue DESC`;

const SQL_PROMOTIONS = `SELECT
    promotion_name,
    COUNT(DISTINCT order_id) as orders_with_promotion,
    SUM(order_total) as total_revenue,
    AVG(order_total) as average_order_value,
    AVG(discount_percent) as average_discount_percent
FROM order_entry_db.analytics.order_details
WHERE promotion_name IS NOT NULL
GROUP BY promotion_name
ORDER BY total_revenue DESC`;

const SQL_TOP_CATEGORY = `SELECT
    category_name,
    COUNT(DISTINCT order_id) as orders_count,
    SUM(line_total) as total_revenue,
    AVG(line_total) as average_order_value
FROM order_entry_db.analytics.order_details
WHERE category_name IS NOT NULL
GROUP BY category_name
ORDER BY total_revenue DESC`;

/** Downstream of the snowflake orders table (a real subset, with degrees). */
const ORDERS_DOWNSTREAM: LineageNode[] = [
  { urn: URNS.orderDetailsSnow, type: "DATASET", degree: 1, platform: "snowflake", name: "ORDER_DETAILS" },
  { urn: URNS.orderDetailsDbt, type: "DATASET", degree: 1, platform: "dbt", name: "order_details" },
  { urn: URNS.tableauOrderMode, type: "DATASET", degree: 2, platform: "tableau", name: "Order Mode", subTypes: ["View", "Custom SQL"] },
  { urn: URNS.tableauPromotions, type: "DATASET", degree: 2, platform: "tableau", name: "Promotions", subTypes: ["View", "Custom SQL"] },
  { urn: URNS.tableauTopCategory, type: "DATASET", degree: 2, platform: "tableau", name: "Top Product Category", subTypes: ["View", "Custom SQL"] },
  { urn: URNS.powerbiOrderDetails, type: "DATASET", degree: 2, platform: "powerbi", name: "ORDER_DETAILS" },
];

/** Column-level carriers of orders.order_total (real: reaches order_details + BI). */
const ORDER_TOTAL_CARRIERS = new Set([
  URNS.orderDetailsSnow,
  URNS.orderDetailsDbt,
  URNS.tableauOrderMode,
  URNS.tableauPromotions,
  URNS.powerbiOrderDetails,
]);

const VIEW_LOGIC: Record<string, string> = {
  [URNS.tableauOrderMode]: SQL_ORDER_MODE,
  [URNS.tableauPromotions]: SQL_PROMOTIONS,
  [URNS.tableauTopCategory]: SQL_TOP_CATEGORY,
};

const SCHEMA_FIELDS: Record<string, string[]> = {
  [URNS.orderDetailsSnow]: ["order_id", "order_date", "order_total", "line_total", "customer_class", "category_name", "promotion_name"],
  [URNS.orderDetailsDbt]: ["order_id", "order_date", "order_total", "line_total"],
  [URNS.powerbiOrderDetails]: ["order_id", "order_total"],
};

export function makeFakeDataHub(): DataHubClient {
  return {
    async resolveDatasetUrn(platform, name) {
      if (platform === "snowflake" && name.endsWith("orders")) return URNS.ordersSnow;
      if (platform === "snowflake" && name.endsWith("order_items")) return URNS.orderItemsSnow;
      return null;
    },
    async getSchemaFields(urn): Promise<SchemaField[]> {
      return (SCHEMA_FIELDS[urn] ?? []).map((fieldPath) => ({ fieldPath }));
    },
    async getDownstream(urn, maxHops): Promise<LineageNode[]> {
      if (isSchemaFieldUrn(urn)) {
        // schemaField downstream — return the carriers for order_total only.
        if (urn.includes(",order_total)")) {
          return ORDERS_DOWNSTREAM.filter((n) => ORDER_TOTAL_CARRIERS.has(n.urn) && n.degree <= maxHops);
        }
        return [];
      }
      if (urn === URNS.ordersSnow) return ORDERS_DOWNSTREAM.filter((n) => n.degree <= maxHops);
      return [];
    },
    async getViewLogic(urn): Promise<ViewLogic | null> {
      const logic = VIEW_LOGIC[urn];
      return logic ? { logic, language: "SQL" } : null;
    },
  };
}
