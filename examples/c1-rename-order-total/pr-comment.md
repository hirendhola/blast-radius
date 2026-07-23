<!-- blast-radius:pr-comment -->

## 💥 Blast Radius: 18 breaking, 9 needs-review across 27 downstream assets

**Change:** `snowflake` · `order_entry_db.order_entry.orders`
- rename column `order_total` → `order_amount`

| 🔴 Breaking | 🟡 Needs review | 🟢 Safe | Downstream |
|---|---|---|---|
| 18 | 9 | 0 | 27 |

<details>
<summary>🔴 <strong>orders</strong> — dbt · 1 hop</summary>

**Evidence**
- _lineage-path_: Column `order_total` flows into orders via column-level lineage (1 hop)
- _schema-reference_: Downstream dataset orders exposes a field named `order_total`

**Generated fix** (`update-dbt-ref`, not applied)
Update the dbt model orders to select `order_amount` (optionally `order_amount as order_total` to preserve the output name during migration).

</details>
<details>
<summary>🔴 <strong>ORDER_DETAILS</strong> — snowflake · 1 hop</summary>

**Evidence**
- _lineage-path_: Column `order_total` flows into ORDER_DETAILS via column-level lineage (1 hop)
- _schema-reference_: Downstream dataset ORDER_DETAILS exposes a field named `order_total`

**Generated fix** (`compatibility-view`, not applied)
Expose the old name during migration.

```sql
-- compatibility shim on order_entry_db.order_entry.orders
CREATE OR REPLACE VIEW order_entry_db.order_entry.orders__compat AS
SELECT *, order_amount AS order_total
FROM order_entry_db.order_entry.orders;
```

</details>
<details>
<summary>🔴 <strong>order_details</strong> — dbt · 2 hops</summary>

**Evidence**
- _stored-query_: Stored SQL on order_details references `order_total`
- _lineage-path_: Column `order_total` flows into order_details via column-level lineage (2 hops)
- _schema-reference_: Downstream dataset order_details exposes a field named `order_total`

```sql
WITH order_details AS (
    SELECT
        -- Order information
        o.order_id,
        o.order_date,
        o.order_mode,
        o.order_status,
        o.order_total,
        o.cost_of_delivery,
        o.delivery_type,
        o.wait_till_complete_yn,
        o.payment_method_code,
        
        -- Customer information
        c.customer_id,
        c.cust_first_name,
        c.cust_last_name,
        c.cust_email,
        c.phone_number,
        c.customer_class,
        
        -- Billing address
        ba.address_line1 AS billing_address_line1,
        ba.address_line2 AS billing_address_line2,
        ba.town_city AS billing_town_city,
        bc.country_name AS billing_country,
        ba.zipcode AS billing_zipcode,
        br.region_name AS billing_region,
        
        -- Shipping address
        da.address_line1 AS shipping_address_line1,
        da.address_line2 AS shipping_address_line2,
        da.town_city AS shipping_town_city,
        dc.country_name AS shipping_country,
        da.zipcode AS shipping_zipcode,
        dr.region_name AS shipping_region,
        
        -- Warehouse information
        w.warehouse_id,
        w.warehouse_name,
        
        -- Promotion information
        p.promotion_id,
        p.promotion_name,
        p.promotion_description
        
    FROM {{ source('order_entry', 'orders') }} o
    
    -- Join to customers
    LEFT JOIN {{ source('order_entry', 'customers') }} c
        ON o.customer_id = c.customer_id
        
    -- Join to billing address through addresses table
    LEFT JOIN {{ source('order_entry', 'addresses') }} ba
        ON o.billing_address_id = ba.address_id
    LEFT JOIN {{ source('order_entry', 'countries') }} bc
        ON ba.country_id = bc.country_id
    LEFT JOIN {{ source('order_entry', 'regions') }} br
        ON ba.region_id = br.region_id
        
    -- Join to shipping address through addresses table
    LEFT JOIN {{ source('order_entry', 'addresses') }} da
        ON o.delivery_address_id = da.address_id
    LEFT JOIN {{ source('order_entry', 'countries') }} dc
        ON da.country_id = dc.country_id
    LEFT JOIN {{ source('order_entry', 'regions') }} dr
        ON da.region_id = dr.region_id
        
    -- Join to warehouse
    LEFT JOIN {{ source('order_entry', 'warehouses') }} w
        ON o.warehouse_id = w.warehouse_id
        
    -- Join to promotions
    LEFT JOIN {{ source('order_entry', 'promotions') }} p
        ON o.promotion_id = p.promotion_id
),

order_line_items AS (
    SELECT
        oi.order_id,
        oi.line_item_id,
        oi.unit_price,
        oi.quantity,
        oi.unit_price * oi.quantity AS line_total,
        oi.dispatch_date,
        oi.return_date,
        oi.gift_wrap,
        oi.condition,
        oi.estimated_delivery,
        
        -- Product information
        p.product_id,
        p.product_name,
        p.product_description,
        p.list_price,
        p.product_status,
        
        -- Category information
        pc.category_id,
        pc.category_name,
        
        -- Inventory information
        i.quantity_on_hand,
        CASE
            WHEN i.quantity_on_hand <= i.restock_level THEN 'Low Stock'
            WHEN i.quantity_on_hand > i.restock_level AND i.quantity_on_hand < i.max_stock_level THEN 'In Stock'
            WHEN i.quantity_on_hand >= i.max_stock_level THEN 'Overstocked'
            ELSE 'Unknown'
        END AS stock_status
        
    FROM {{ source('order_entry', 'order_items') }} oi
    
    -- Join to products
    LEFT JOIN {{ source('order_entry', 'products') }} p
        ON oi.product_id = p.product_id
        
    -- Join to product categories
    LEFT JOIN {{ source('order_entry', 'product_categories') }} pc
        ON p.category_id = pc.category_id
        
    -- Join to inventory for the corresponding warehouse of the order
    LEFT JOIN {{ source('order_entry', 'orders') }} o
        ON oi.order_id = o.order_id
    LEFT JOIN {{ source('order_entry', 'inventories') }} i
        ON p.product_id = i.product_id AND o.warehouse_id = i.warehouse_id
)

SELECT
    -- Order header information
    od.*,
    
    -- Order line item information
    li.line_item_id,
    li.product_id,
    li.product_name,
    li.product_description,
    li.category_id,
    li.category_name,
    li.unit_price,
    li.quantity,
    li.line_total,
    li.dispatch_date,
    li.return_date,
    li.gift_wrap,
    li.condition,
    li.estimated_delivery,
    li.list_price,
    li.product_status,
    li.quantity_on_hand,
    li.stock_status,
    
    -- Calculate discount amount and percentage
    CASE 
        WHEN li.list_price > 0 THEN (li.list_price - li.unit_price) 
        ELSE 0 
    END AS discount_amount,
    
    CASE 
        WHEN li.list_price > 0 THEN ((li.list_price - li.unit_price) / li.list_price) * 100 
        ELSE 0 
    END AS discount_percent,
    
    -- Delivery status calculation
    CASE
        WHEN li.dispatch_date IS NULL THEN 'Not Shipped'
        WHEN li.dispatch_date IS NOT NULL AND CURRENT_DATE() < li.estimated_delivery THEN 'In Transit'
        WHEN li.dispatch_date IS NOT NULL AND CURRENT_DATE() >= li.estimated_delivery THEN 'Delivered'
        ELSE 'Unknown'
    END AS delivery_status,
    
    -- Return status
    CASE
        WHEN li.return_date IS NOT NULL THEN 'Returned'
        ELSE 'Not Returned'
    END AS return_status,

    -- Current timestamp
    CURRENT_TIMESTAMP(9) AS updated_at
    
FROM order_details od
JOIN order_line_items li 
    ON od.order_id = li.order_id
ORDER BY od.order_date DESC, od.order_id, li.line_item_id
```

**Generated fix** (`rewrite-sql`, not applied)
Rewrite order_details: replace `order_total` with `order_amount`.

```sql
WITH order_details AS (
    SELECT
        -- Order information
        o.order_id,
        o.order_date,
        o.order_mode,
        o.order_status,
        o.order_total,
        o.cost_of_delivery,
        o.delivery_type,
        o.wait_till_complete_yn,
        o.payment_method_code,
        
        -- Customer information
        c.customer_id,
        c.cust_first_name,
        c.cust_last_name,
        c.cust_email,
        c.phone_number,
        c.customer_class,
        
        -- Billing address
        ba.address_line1 AS billing_address_line1,
        ba.address_line2 AS billing_address_line2,
        ba.town_city AS billing_town_city,
        bc.country_name AS billing_country,
        ba.zipcode AS billing_zipcode,
        br.region_name AS billing_region,
        
        -- Shipping address
        da.address_line1 AS shipping_address_line1,
        da.address_line2 AS shipping_address_line2,
        da.town_city AS shipping_town_city,
        dc.country_name AS shipping_country,
        da.zipcode AS shipping_zipcode,
        dr.region_name AS shipping_region,
        
        -- Warehouse information
        w.warehouse_id,
        w.warehouse_name,
        
        -- Promotion information
        p.promotion_id,
        p.promotion_name,
        p.promotion_description
        
    FROM {{ source('order_entry', 'orders') }} o
    
    -- Join to customers
    LEFT JOIN {{ source('order_entry', 'customers') }} c
        ON o.customer_id = c.customer_id
        
    -- Join to billing address through addresses table
    LEFT JOIN {{ source('order_entry', 'addresses') }} ba
        ON o.billing_address_id = ba.address_id
    LEFT JOIN {{ source('order_entry', 'countries') }} bc
        ON ba.country_id = bc.country_id
    LEFT JOIN {{ source('order_entry', 'regions') }} br
        ON ba.region_id = br.region_id
        
    -- Join to shipping address through addresses table
    LEFT JOIN {{ source('order_entry', 'addresses') }} da
        ON o.delivery_address_id = da.address_id
    LEFT JOIN {{ source('order_entry', 'countries') }} dc
        ON da.country_id = dc.country_id
    LEFT JOIN {{ source('order_entry', 'regions') }} dr
        ON da.region_id = dr.region_id
        
    -- Join to warehouse
    LEFT JOIN {{ source('order_entry', 'warehouses') }} w
        ON o.warehouse_id = w.warehouse_id
        
    -- Join to promotions
    LEFT JOIN {{ source('order_entry', 'promotions') }} p
        ON o.promotion_id = p.promotion_id
),

order_line_items AS (
    SELECT
        oi.order_id,
        oi.line_item_id,
        oi.unit_price,
        oi.quantity,
        oi.unit_price * oi.quantity AS line_total,
        oi.dispatch_date,
        oi.return_date,
        oi.gift_wrap,
        oi.condition,
        oi.estimated_delivery,
        
        -- Product information
        p.product_id,
        p.product_name,
        p.product_description,
        p.list_price,
        p.product_status,
        
        -- Category information
        pc.category_id,
        pc.category_name,
        
        -- Inventory information
        i.quantity_on_hand,
        CASE
            WHEN i.quantity_on_hand <= i.restock_level THEN 'Low Stock'
            WHEN i.quantity_on_hand > i.restock_level AND i.quantity_on_hand < i.max_stock_level THEN 'In Stock'
            WHEN i.quantity_on_hand >= i.max_stock_level THEN 'Overstocked'
            ELSE 'Unknown'
        END AS stock_status
        
    FROM {{ source('order_entry', 'order_items') }} oi
    
    -- Join to products
    LEFT JOIN {{ source('order_entry', 'products') }} p
        ON oi.product_id = p.product_id
        
    -- Join to product categories
    LEFT JOIN {{ source('order_entry', 'product_categories') }} pc
        ON p.category_id = pc.category_id
        
    -- Join to inventory for the corresponding warehouse of the order
    LEFT JOIN {{ source('order_entry', 'orders') }} o
        ON oi.order_id = o.order_id
    LEFT JOIN {{ source('order_entry', 'inventories') }} i
        ON p.product_id = i.product_id AND o.warehouse_id = i.warehouse_id
)

SELECT
    -- Order header information
    od.*,
    
    -- Order line item information
    li.line_item_id,
    li.product_id,
    li.product_name,
    li.product_description,
    li.category_id,
    li.category_name,
    li.unit_price,
    li.quantity,
    li.line_total,
    li.dispatch_date,
    li.return_date,
    li.gift_wrap,
    li.condition,
    li.estimated_delivery,
    li.list_price,
    li.product_status,
    li.quantity_on_hand,
    li.stock_status,
    
    -- Calculate discount amount and percentage
    CASE 
        WHEN li.list_price > 0 THEN (li.list_price - li.unit_price) 
        ELSE 0 
    END AS discount_amount,
    
    CASE 
        WHEN li.list_price > 0 THEN ((li.list_price - li.unit_price) / li.list_price) * 100 
        ELSE 0 
    END AS discount_percent,
    
    -- Delivery status calculation
    CASE
        WHEN li.dispatch_date IS NULL THEN 'Not Shipped'
        WHEN li.dispatch_date IS NOT NULL AND CURRENT_DATE() < li.estimated_delivery THEN 'In Transit'
        WHEN li.dispatch_date IS NOT NULL AND CURRENT_DATE() >= li.estimated_delivery THEN 'Delivered'
        ELSE 'Unknown'
    END AS delivery_status,
    
    -- Return status
    CASE
        WHEN li.return_date IS NOT NULL THEN 'Returned'
        ELSE 'Not Returned'
    END AS return_status,

    -- Current timestamp
    CURRENT_TIMESTAMP(9) AS updated_at
    
FROM order_details od
JOIN order_line_items li 
    ON od.order_id = li.order_id
ORDER BY od.order_date DESC, od.order_id, li.line_item_id
```

</details>
<details>
<summary>🔴 <strong>order_history</strong> — dbt · 2 hops</summary>

**Evidence**
- _stored-query_: Stored SQL on order_history references `order_total`
- _lineage-path_: Column `order_total` flows into order_history via column-level lineage (2 hops)
- _schema-reference_: Downstream dataset order_history exposes a field named `order_total`

```sql
{{
    config(
        materialized='incremental',
        post_hook=[
            "DELETE FROM {{ this }} WHERE as_of_date < dateadd(day, -5, current_timestamp())"
        ]
    )
}}

select
  order_id
  , customer_id
  , order_status
  , order_total
  , updated_at::date as as_of_date

from
  {{ ref('order_details') }}

{% if is_incremental() %}

  -- this filter will only be applied on an incremental run
  where updated_at > (select max(as_of_date) from {{ this }})

{% endif %}
```

**Generated fix** (`rewrite-sql`, not applied)
Rewrite order_history: replace `order_total` with `order_amount`.

```sql
{{
    config(
        materialized='incremental',
        post_hook=[
            "DELETE FROM {{ this }} WHERE as_of_date < dateadd(day, -5, current_timestamp())"
        ]
    )
}}

select
  order_id
  , customer_id
  , order_status
  , order_amount
  , updated_at::date as as_of_date

from
  {{ ref('order_details') }}

{% if is_incremental() %}

  -- this filter will only be applied on an incremental run
  where updated_at > (select max(as_of_date) from {{ this }})

{% endif %}
```

</details>
<details>
<summary>🔴 <strong>order_details</strong> — looker · 2 hops</summary>

**Evidence**
- _stored-query_: Stored SQL on order_details references `order_total`
- _lineage-path_: Column `order_total` flows into order_details via column-level lineage (2 hops)
- _schema-reference_: Downstream dataset order_details exposes a field named `order_total`

```sql
# The name of this view in Looker is "Order Details"
view: order_details {
  # The sql_table_name parameter indicates the underlying database table
  # to be used for all fields in this view.
  sql_table_name: "ANALYTICS"."ORDER_DETAILS" ;;

  # No primary key is defined for this view. In order to join this view in an Explore,
  # define primary_key: yes on a dimension that has no repeated values.

    # Here's what a typical dimension looks like in LookML.
    # A dimension is a groupable field that can be used to filter query results.
    # This dimension will be called "Billing Address Line1" in Explore.

  dimension: billing_address_line1 {
    type: string
    sql: ${TABLE}."BILLING_ADDRESS_LINE1" ;;
  }

  dimension: billing_address_line2 {
    type: string
    sql: ${TABLE}."BILLING_ADDRESS_LINE2" ;;
  }

  dimension: billing_country {
    type: string
    sql: ${TABLE}."BILLING_COUNTRY" ;;
  }

  dimension: billing_region {
    type: string
    sql: ${TABLE}."BILLING_REGION" ;;
  }

  dimension: billing_town_city {
    type: string
    sql: ${TABLE}."BILLING_TOWN_CITY" ;;
  }

  dimension: billing_zipcode {
    type: number
    sql: ${TABLE}."BILLING_ZIPCODE" ;;
  }

  dimension: category_id {
    type: number
    sql: ${TABLE}."CATEGORY_ID" ;;
  }

  dimension: category_name {
    type: string
    sql: ${TABLE}."CATEGORY_NAME" ;;
  }

  dimension: condition {
    type: string
    sql: ${TABLE}."CONDITION" ;;
  }

  dimension: cost_of_delivery {
    type: number
    sql: ${TABLE}."COST_OF_DELIVERY" ;;
  }

  dimension: cust_email {
    type: string
    sql: ${TABLE}."CUST_EMAIL" ;;
  }

  dimension: cust_first_name {
    type: string
    sql: ${TABLE}."CUST_FIRST_NAME" ;;
  }

  dimension: cust_last_name {
    type: string
    sql: ${TABLE}."CUST_LAST_NAME" ;;
  }

  dimension: customer_class {
    type: string
    sql: ${TABLE}."CUSTOMER_CLASS" ;;
  }

  dimension: customer_id {
    type: number
    sql: ${TABLE}."CUSTOMER_ID" ;;
  }

  dimension: delivery_status {
    type: string
    sql: ${TABLE}."DELIVERY_STATUS" ;;
  }

  dimension: delivery_type {
    type: string
    sql: ${TABLE}."DELIVERY_TYPE" ;;
  }

  dimension: discount_amount {
    type: number
    sql: ${TABLE}."DISCOUNT_AMOUNT" ;;
  }

  dimension: discount_percent {
    type: number
    sql: ${TABLE}."DISCOUNT_PERCENT" ;;
  }

  dimension: dispatch_date {
    type: string
    sql: ${TABLE}."DISPATCH_DATE" ;;
  }

  dimension: estimated_delivery {
    type: string
    sql: ${TABLE}."ESTIMATED_DELIVERY" ;;
  }

  dimension: gift_wrap {
    type: string
    sql: ${TABLE}."GIFT_WRAP" ;;
  }

  dimension: line_item_id {
    type: number
    sql: ${TABLE}."LINE_ITEM_ID" ;;
  }

  dimension: line_total {
    type: number
    sql: ${TABLE}."LINE_TOTAL" ;;
  }

  dimension: list_price {
    type: number
    sql: ${TABLE}."LIST_PRICE" ;;
  }

  dimension: order_date {
    type: string
    sql: ${TABLE}."ORDER_DATE" ;;
  }

  dimension: order_date_timestamp {
    type: date_time
    sql: TO_TIMESTAMP(${TABLE}."ORDER_DATE", 'YYYY-MM-DD HH24:MI:SS') ;;
  }

  dimension: order_id {
    type: number
    sql: ${TABLE}."ORDER_ID" ;;
  }

  dimension: order_mode {
    type: string
    sql: ${TABLE}."ORDER_MODE" ;;
  }

  dimension: order_status {
    type: number
    sql: ${TABLE}."ORDER_STATUS" ;;
  }

  dimension: order_total {
    type: number
    sql: ${TABLE}."ORDER_TOTAL" ;;
  }

  dimension: payment_method_code {
    type: string
    sql: ${TABLE}."PAYMENT_METHOD_CODE" ;;
  }

  dimension: phone_number {
    type: string
    sql: ${TABLE}."PHONE_NUMBER" ;;
  }

  dimension: product_description {
    type: string
    sql: ${TABLE}."PRODUCT_DESCRIPTION" ;;
  }

  dimension: product_id {
    type: number
    sql: ${TABLE}."PRODUCT_ID" ;;
  }

  dimension: product_name {
    type: string
    sql: ${TABLE}."PRODUCT_NAME" ;;
  }

  dimension: product_status {
    type: string
    sql: ${TABLE}."PRODUCT_STATUS" ;;
  }

  dimension: promotion_description {
    type: string
    sql: ${TABLE}."PROMOTION_DESCRIPTION" ;;
  }

  dimension: promotion_id {
    type: number
    sql: ${TABLE}."PROMOTION_ID" ;;
  }

  dimension: promotion_name {
    type: string
    sql: ${TABLE}."PROMOTION_NAME" ;;
  }

  dimension: quantity {
    type: number
    sql: ${TABLE}."QUANTITY" ;;
  }

  dimension: quantity_on_hand {
    type: number
    sql: ${TABLE}."QUANTITY_ON_HAND" ;;
  }

  dimension: return_date {
    type: string
    sql: ${TABLE}."RETURN_DATE" ;;
  }

  dimension: return_status {
    type: string
    sql: ${TABLE}."RETURN_STATUS" ;;
  }

  dimension: shipping_address_line1 {
    type: string
    sql: ${TABLE}."SHIPPING_ADDRESS_LINE1" ;;
  }

  dimension: shipping_address_line2 {
    type: string
    sql: ${TABLE}."SHIPPING_ADDRESS_LINE2" ;;
  }

  dimension: shipping_country {
    type: string
    sql: ${TABLE}."SHIPPING_COUNTRY" ;;
  }

  dimension: shipping_region {
    type: string
    sql: ${TABLE}."SHIPPING_REGION" ;;
  }

  dimension: shipping_town_city {
    type: string
    sql: ${TABLE}."SHIPPING_TOWN_CITY" ;;
  }

  dimension: shipping_zipcode {
    type: number
    sql: ${TABLE}."SHIPPING_ZIPCODE" ;;
  }

  dimension: stock_status {
    type: string
    sql: ${TABLE}."STOCK_STATUS" ;;
  }

  dimension: unit_price {
    type: number
    sql: ${TABLE}."UNIT_PRICE" ;;
  }
  # Dates and timestamps can be represented in Looker using a dimension group of type: time.
  # Looker converts dates and timestamps to the specified timeframes within the dimension group.

  dimension_group: updated {
    type: time
    timeframes: [raw, time, date, week, month, quarter, year]
    sql: ${TABLE}."UPDATED_AT" ;;
  }

  dimension: wait_till_complete_yn {
    type: string
    sql: ${TABLE}."WAIT_TILL_COMPLETE_YN" ;;
  }

  dimension: warehouse_id {
    type: number
    sql: ${TABLE}."WAREHOUSE_ID" ;;
  }

  dimension: warehouse_name {
    type: string
    sql: ${TABLE}."WAREHOUSE_NAME" ;;
  }
  measure: count {
    type: count
    drill_fields: [detail*]
  }

  # ----- Sets of fields for drilling ------
  set: detail {
    fields: [
  product_name,
  warehouse_name,
  category_name,
  cust_first_name,
  promotion_name,
  cust_last_name
  ]
  }

}
```

**Generated fix** (`rewrite-sql`, not applied)
Rewrite order_details: replace `order_total` with `order_amount`.

```sql
# The name of this view in Looker is "Order Details"
view: order_details {
  # The sql_table_name parameter indicates the underlying database table
  # to be used for all fields in this view.
  sql_table_name: "ANALYTICS"."ORDER_DETAILS" ;;

  # No primary key is defined for this view. In order to join this view in an Explore,
  # define primary_key: yes on a dimension that has no repeated values.

    # Here's what a typical dimension looks like in LookML.
    # A dimension is a groupable field that can be used to filter query results.
    # This dimension will be called "Billing Address Line1" in Explore.

  dimension: billing_address_line1 {
    type: string
    sql: ${TABLE}."BILLING_ADDRESS_LINE1" ;;
  }

  dimension: billing_address_line2 {
    type: string
    sql: ${TABLE}."BILLING_ADDRESS_LINE2" ;;
  }

  dimension: billing_country {
    type: string
    sql: ${TABLE}."BILLING_COUNTRY" ;;
  }

  dimension: billing_region {
    type: string
    sql: ${TABLE}."BILLING_REGION" ;;
  }

  dimension: billing_town_city {
    type: string
    sql: ${TABLE}."BILLING_TOWN_CITY" ;;
  }

  dimension: billing_zipcode {
    type: number
    sql: ${TABLE}."BILLING_ZIPCODE" ;;
  }

  dimension: category_id {
    type: number
    sql: ${TABLE}."CATEGORY_ID" ;;
  }

  dimension: category_name {
    type: string
    sql: ${TABLE}."CATEGORY_NAME" ;;
  }

  dimension: condition {
    type: string
    sql: ${TABLE}."CONDITION" ;;
  }

  dimension: cost_of_delivery {
    type: number
    sql: ${TABLE}."COST_OF_DELIVERY" ;;
  }

  dimension: cust_email {
    type: string
    sql: ${TABLE}."CUST_EMAIL" ;;
  }

  dimension: cust_first_name {
    type: string
    sql: ${TABLE}."CUST_FIRST_NAME" ;;
  }

  dimension: cust_last_name {
    type: string
    sql: ${TABLE}."CUST_LAST_NAME" ;;
  }

  dimension: customer_class {
    type: string
    sql: ${TABLE}."CUSTOMER_CLASS" ;;
  }

  dimension: customer_id {
    type: number
    sql: ${TABLE}."CUSTOMER_ID" ;;
  }

  dimension: delivery_status {
    type: string
    sql: ${TABLE}."DELIVERY_STATUS" ;;
  }

  dimension: delivery_type {
    type: string
    sql: ${TABLE}."DELIVERY_TYPE" ;;
  }

  dimension: discount_amount {
    type: number
    sql: ${TABLE}."DISCOUNT_AMOUNT" ;;
  }

  dimension: discount_percent {
    type: number
    sql: ${TABLE}."DISCOUNT_PERCENT" ;;
  }

  dimension: dispatch_date {
    type: string
    sql: ${TABLE}."DISPATCH_DATE" ;;
  }

  dimension: estimated_delivery {
    type: string
    sql: ${TABLE}."ESTIMATED_DELIVERY" ;;
  }

  dimension: gift_wrap {
    type: string
    sql: ${TABLE}."GIFT_WRAP" ;;
  }

  dimension: line_item_id {
    type: number
    sql: ${TABLE}."LINE_ITEM_ID" ;;
  }

  dimension: line_total {
    type: number
    sql: ${TABLE}."LINE_TOTAL" ;;
  }

  dimension: list_price {
    type: number
    sql: ${TABLE}."LIST_PRICE" ;;
  }

  dimension: order_date {
    type: string
    sql: ${TABLE}."ORDER_DATE" ;;
  }

  dimension: order_date_timestamp {
    type: date_time
    sql: TO_TIMESTAMP(${TABLE}."ORDER_DATE", 'YYYY-MM-DD HH24:MI:SS') ;;
  }

  dimension: order_id {
    type: number
    sql: ${TABLE}."ORDER_ID" ;;
  }

  dimension: order_mode {
    type: string
    sql: ${TABLE}."ORDER_MODE" ;;
  }

  dimension: order_status {
    type: number
    sql: ${TABLE}."ORDER_STATUS" ;;
  }

  dimension: order_amount {
    type: number
    sql: ${TABLE}."order_amount" ;;
  }

  dimension: payment_method_code {
    type: string
    sql: ${TABLE}."PAYMENT_METHOD_CODE" ;;
  }

  dimension: phone_number {
    type: string
    sql: ${TABLE}."PHONE_NUMBER" ;;
  }

  dimension: product_description {
    type: string
    sql: ${TABLE}."PRODUCT_DESCRIPTION" ;;
  }

  dimension: product_id {
    type: number
    sql: ${TABLE}."PRODUCT_ID" ;;
  }

  dimension: product_name {
    type: string
    sql: ${TABLE}."PRODUCT_NAME" ;;
  }

  dimension: product_status {
    type: string
    sql: ${TABLE}."PRODUCT_STATUS" ;;
  }

  dimension: promotion_description {
    type: string
    sql: ${TABLE}."PROMOTION_DESCRIPTION" ;;
  }

  dimension: promotion_id {
    type: number
    sql: ${TABLE}."PROMOTION_ID" ;;
  }

  dimension: promotion_name {
    type: string
    sql: ${TABLE}."PROMOTION_NAME" ;;
  }

  dimension: quantity {
    type: number
    sql: ${TABLE}."QUANTITY" ;;
  }

  dimension: quantity_on_hand {
    type: number
    sql: ${TABLE}."QUANTITY_ON_HAND" ;;
  }

  dimension: return_date {
    type: string
    sql: ${TABLE}."RETURN_DATE" ;;
  }

  dimension: return_status {
    type: string
    sql: ${TABLE}."RETURN_STATUS" ;;
  }

  dimension: shipping_address_line1 {
    type: string
    sql: ${TABLE}."SHIPPING_ADDRESS_LINE1" ;;
  }

  dimension: shipping_address_line2 {
    type: string
    sql: ${TABLE}."SHIPPING_ADDRESS_LINE2" ;;
  }

  dimension: shipping_country {
    type: string
    sql: ${TABLE}."SHIPPING_COUNTRY" ;;
  }

  dimension: shipping_region {
    type: string
    sql: ${TABLE}."SHIPPING_REGION" ;;
  }

  dimension: shipping_town_city {
    type: string
    sql: ${TABLE}."SHIPPING_TOWN_CITY" ;;
  }

  dimension: shipping_zipcode {
    type: number
    sql: ${TABLE}."SHIPPING_ZIPCODE" ;;
  }

  dimension: stock_status {
    type: string
    sql: ${TABLE}."STOCK_STATUS" ;;
  }

  dimension: unit_price {
    type: number
    sql: ${TABLE}."UNIT_PRICE" ;;
  }
  # Dates and timestamps can be represented in Looker using a dimension group of type: time.
  # Looker converts dates and timestamps to the specified timeframes within the dimension group.

  dimension_group: updated {
    type: time
    timeframes: [raw, time, date, week, month, quarter, year]
    sql: ${TABLE}."UPDATED_AT" ;;
  }

  dimension: wait_till_complete_yn {
    type: string
    sql: ${TABLE}."WAIT_TILL_COMPLETE_YN" ;;
  }

  dimension: warehouse_id {
    type: number
    sql: ${TABLE}."WAREHOUSE_ID" ;;
  }

  dimension: warehouse_name {
    type: string
    sql: ${TABLE}."WAREHOUSE_NAME" ;;
  }
  measure: count {
    type: count
    drill_fields: [detail*]
  }

  # ----- Sets of fields for drilling ------
  set: detail {
    fields: [
  product_name,
  warehouse_name,
  category_name,
  cust_first_name,
  promotion_name,
  cust_last_name
  ]
  }

}
```

</details>
<details>
<summary>🔴 <strong>ORDER_DETAILS</strong> — powerbi · 2 hops</summary>

**Evidence**
- _lineage-path_: Column `order_total` flows into ORDER_DETAILS via column-level lineage (2 hops)
- _schema-reference_: Downstream dataset ORDER_DETAILS exposes a field named `order_total`

**Generated fix** (`compatibility-view`, not applied)
Expose the old name during migration.

```sql
-- compatibility shim on order_entry_db.order_entry.orders
CREATE OR REPLACE VIEW order_entry_db.order_entry.orders__compat AS
SELECT *, order_amount AS order_total
FROM order_entry_db.order_entry.orders;
```

</details>
<details>
<summary>🔴 <strong>Customer Analytics Measures</strong> — powerbi · 2 hops</summary>

**Evidence**
- _lineage-path_: Column `order_total` flows into Customer Analytics Measures via column-level lineage (2 hops)

**Generated fix** (`compatibility-view`, not applied)
Expose the old name during migration.

```sql
-- compatibility shim on order_entry_db.order_entry.orders
CREATE OR REPLACE VIEW order_entry_db.order_entry.orders__compat AS
SELECT *, order_amount AS order_total
FROM order_entry_db.order_entry.orders;
```

</details>
<details>
<summary>🔴 <strong>Essential KPI Measures</strong> — powerbi · 2 hops</summary>

**Evidence**
- _lineage-path_: Column `order_total` flows into Essential KPI Measures via column-level lineage (2 hops)

**Generated fix** (`compatibility-view`, not applied)
Expose the old name during migration.

```sql
-- compatibility shim on order_entry_db.order_entry.orders
CREATE OR REPLACE VIEW order_entry_db.order_entry.orders__compat AS
SELECT *, order_amount AS order_total
FROM order_entry_db.order_entry.orders;
```

</details>
<details>
<summary>🔴 <strong>Geographic Measures</strong> — powerbi · 2 hops</summary>

**Evidence**
- _lineage-path_: Column `order_total` flows into Geographic Measures via column-level lineage (2 hops)

**Generated fix** (`compatibility-view`, not applied)
Expose the old name during migration.

```sql
-- compatibility shim on order_entry_db.order_entry.orders
CREATE OR REPLACE VIEW order_entry_db.order_entry.orders__compat AS
SELECT *, order_amount AS order_total
FROM order_entry_db.order_entry.orders;
```

</details>
<details>
<summary>🔴 <strong>Product Perfromance Measures</strong> — powerbi · 2 hops</summary>

**Evidence**
- _lineage-path_: Column `order_total` flows into Product Perfromance Measures via column-level lineage (2 hops)

**Generated fix** (`compatibility-view`, not applied)
Expose the old name during migration.

```sql
-- compatibility shim on order_entry_db.order_entry.orders
CREATE OR REPLACE VIEW order_entry_db.order_entry.orders__compat AS
SELECT *, order_amount AS order_total
FROM order_entry_db.order_entry.orders;
```

</details>

_...and 17 more affected assets — see the full report in DataHub._

---
_Fixes above are **generated, not applied** — a human approves before anything is marked resolved. Read-only analysis over DataHub's real lineage graph, via [Blast Radius](https://github.com/)._