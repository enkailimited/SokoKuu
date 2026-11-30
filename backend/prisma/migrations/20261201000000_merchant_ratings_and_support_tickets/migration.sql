ALTER TABLE business_profiles ADD COLUMN average_rating DOUBLE PRECISION NOT NULL DEFAULT 5.0 CHECK (average_rating BETWEEN 1 AND 5), ADD COLUMN total_reviews_count INTEGER NOT NULL DEFAULT 0 CHECK (total_reviews_count >= 0);
CREATE TABLE merchant_reviews (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(), order_id UUID NOT NULL UNIQUE REFERENCES orders(id),
 reviewer_user_id UUID NOT NULL REFERENCES users(id), seller_business_id UUID NOT NULL REFERENCES business_profiles(id),
 driver_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
 merchant_rating INTEGER NOT NULL CHECK (merchant_rating BETWEEN 1 AND 5), driver_rating INTEGER CHECK (driver_rating BETWEEN 1 AND 5),
 quick_tags TEXT[] NOT NULL DEFAULT '{}', comment TEXT, created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE INDEX merchant_reviews_seller_business_id_created_at_idx ON merchant_reviews(seller_business_id,created_at);
CREATE TABLE support_tickets (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(), ticket_code TEXT NOT NULL UNIQUE, user_id UUID NOT NULL REFERENCES users(id),
 business_profile_id UUID REFERENCES business_profiles(id) ON DELETE SET NULL, order_id UUID REFERENCES orders(id) ON DELETE SET NULL,
 category TEXT NOT NULL CHECK (category IN ('ORDER_DELAY','PAYMENT_ISSUE','DAMAGED_GOODS','ACCOUNT_PIN','OTHER')),
 subject TEXT NOT NULL, priority TEXT NOT NULL DEFAULT 'NORMAL' CHECK (priority IN ('LOW','NORMAL','HIGH','URGENT')),
 status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','IN_PROGRESS','RESOLVED','CLOSED')),
 resolved_by_admin_id UUID, resolved_at TIMESTAMPTZ(6), created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE INDEX support_tickets_user_id_updated_at_idx ON support_tickets(user_id,updated_at);
CREATE INDEX support_tickets_status_priority_updated_at_idx ON support_tickets(status,priority,updated_at);
CREATE TABLE support_ticket_messages (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(), ticket_id UUID NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
 sender_user_id UUID NOT NULL REFERENCES users(id), sender_role TEXT NOT NULL, message TEXT NOT NULL,
 attachment_url TEXT, created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE INDEX support_ticket_messages_ticket_id_created_at_idx ON support_ticket_messages(ticket_id,created_at);
