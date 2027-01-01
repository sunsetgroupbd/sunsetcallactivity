"""Automatic safe column check/migration on app startup."""
import logging
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine

logger = logging.getLogger(__name__)


async def ensure_schema_updates(engine: AsyncEngine, is_sqlite: bool) -> None:
    if is_sqlite:
        try:
            async with engine.begin() as conn:
                result = await conn.execute(text("PRAGMA table_info(sales_collection_entries)"))
                existing_cols = {row[1] for row in result.fetchall()}
                if not existing_cols:
                    return

                for col_name, col_type in [
                    ("customer_phone", "VARCHAR(50)"),
                    ("expected_payment_date", "DATE"),
                    ("commitment_percentage", "INTEGER"),
                    ("reschedule_count", "INTEGER NOT NULL DEFAULT 0"),
                    ("reschedule_history", "JSON"),
                ]:
                    if col_name not in existing_cols:
                        try:
                            await conn.execute(text(f"ALTER TABLE sales_collection_entries ADD COLUMN {col_name} {col_type}"))
                            logger.info("Added %s to sales_collection_entries", col_name)
                        except Exception as e:
                            logger.warning("Error adding %s to sales_collection_entries: %s", col_name, e)

                # Daily report counters (WhatsApp calls dialed)
                result_reports = await conn.execute(text("PRAGMA table_info(daily_activity_reports)"))
                report_cols = {row[1] for row in result_reports.fetchall()}
                for col_name, col_type in [
                    ("whatsapp_package_text_count", "INTEGER NOT NULL DEFAULT 0"),
                    ("whatsapp_call_count", "INTEGER NOT NULL DEFAULT 0"),
                ]:
                    if report_cols and col_name not in report_cols:
                        try:
                            await conn.execute(text(f"ALTER TABLE daily_activity_reports ADD COLUMN {col_name} {col_type}"))
                            logger.info("Added %s to daily_activity_reports", col_name)
                        except Exception as e:
                            logger.warning("Error adding %s to daily_activity_reports: %s", col_name, e)

                # Ensure users.phone, users.designation, users.team_id, users.reporting_manager_id, users.client_share_count exist
                result_users = await conn.execute(text("PRAGMA table_info(users)"))
                user_cols = {row[1] for row in result_users.fetchall()}
                if user_cols and "phone" not in user_cols:
                    try:
                        await conn.execute(text("ALTER TABLE users ADD COLUMN phone VARCHAR(50)"))
                        logger.info("Added phone to users table")
                    except Exception as e:
                        logger.warning("Error adding phone to users: %s", e)

                if user_cols and "designation" not in user_cols:
                    try:
                        await conn.execute(text("ALTER TABLE users ADD COLUMN designation VARCHAR(150)"))
                        logger.info("Added designation to users table")
                    except Exception as e:
                        logger.warning("Error adding designation to users: %s", e)

                if user_cols and "team_id" not in user_cols:
                    try:
                        await conn.execute(text("ALTER TABLE users ADD COLUMN team_id INTEGER REFERENCES teams(id) ON DELETE SET NULL"))
                        logger.info("Added team_id to users table")
                    except Exception as e:
                        logger.warning("Error adding team_id to users: %s", e)

                if user_cols and "reporting_manager_id" not in user_cols:
                    try:
                        await conn.execute(text("ALTER TABLE users ADD COLUMN reporting_manager_id INTEGER REFERENCES users(id) ON DELETE SET NULL"))
                        logger.info("Added reporting_manager_id to users table")
                    except Exception as e:
                        logger.warning("Error adding reporting_manager_id to users: %s", e)

                if user_cols and "client_count" not in user_cols:
                    try:
                        await conn.execute(text("ALTER TABLE users ADD COLUMN client_count INTEGER NOT NULL DEFAULT 0"))
                        logger.info("Added client_count to users table")
                    except Exception as e:
                        logger.warning("Error adding client_count to users: %s", e)

                if user_cols and "client_share_count" not in user_cols:
                    try:
                        await conn.execute(text("ALTER TABLE users ADD COLUMN client_share_count INTEGER NOT NULL DEFAULT 0"))
                        logger.info("Added client_share_count to users table")
                    except Exception as e:
                        logger.warning("Error adding client_share_count to users: %s", e)

                # Ensure teams table exists for dynamic team hierarchy
                await conn.execute(text("""
                    CREATE TABLE IF NOT EXISTS teams (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        name VARCHAR(100) NOT NULL UNIQUE,
                        director_name VARCHAR(150),
                        display_order INTEGER NOT NULL DEFAULT 0,
                        is_active BOOLEAN NOT NULL DEFAULT 1,
                        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                    )
                """))
                await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_teams_name ON teams(name)"))

                # Seed default teams ONLY if table is completely empty
                res_teams = await conn.execute(text("SELECT COUNT(*) FROM teams"))
                team_count = res_teams.scalar() or 0
                if team_count == 0:
                    await conn.execute(text("""
                        INSERT INTO teams (name, director_name, display_order, is_active)
                        VALUES 
                            ('Gazi Sir Group', 'Gazi Sir', 1, 1),
                            ('Hasib Sir Group', 'Hasib Sir', 2, 1)
                    """))
                    logger.info("Seeded default teams into empty teams table")
                else:
                    # Safe cleanup of duplicate 'Gazi Sir Team' if 'Gazi Sir Group' exists
                    try:
                        await conn.execute(text("""
                            UPDATE users SET team_id = (SELECT id FROM teams WHERE name = 'Gazi Sir Group' LIMIT 1)
                            WHERE team_id = (SELECT id FROM teams WHERE name = 'Gazi Sir Team' LIMIT 1)
                            AND EXISTS (SELECT 1 FROM teams WHERE name = 'Gazi Sir Group')
                            AND EXISTS (SELECT 1 FROM teams WHERE name = 'Gazi Sir Team');
                        """))
                        await conn.execute(text("""
                            DELETE FROM teams 
                            WHERE name = 'Gazi Sir Team' 
                            AND EXISTS (SELECT 1 FROM teams WHERE name = 'Gazi Sir Group');
                        """))
                        await conn.execute(text("""
                            UPDATE users SET team_id = (SELECT id FROM teams WHERE name = 'Hasib Sir Group' LIMIT 1)
                            WHERE team_id = (SELECT id FROM teams WHERE name = 'Hasib Sir Team' LIMIT 1)
                            AND EXISTS (SELECT 1 FROM teams WHERE name = 'Hasib Sir Group')
                            AND EXISTS (SELECT 1 FROM teams WHERE name = 'Hasib Sir Team');
                        """))
                        await conn.execute(text("""
                            DELETE FROM teams 
                            WHERE name = 'Hasib Sir Team' 
                            AND EXISTS (SELECT 1 FROM teams WHERE name = 'Hasib Sir Group');
                        """))
                    except Exception as e_clean:
                        logger.warning("Teams cleanup check: %s", e_clean)

                # Ensure daily_targets.emi_target exists
                result_targets = await conn.execute(text("PRAGMA table_info(daily_targets)"))
                target_cols = {row[1] for row in result_targets.fetchall()}
                if target_cols and "emi_target" not in target_cols:
                    try:
                        await conn.execute(text("ALTER TABLE daily_targets ADD COLUMN emi_target NUMERIC(15, 2)"))
                        logger.info("Added emi_target to daily_targets table")
                    except Exception as e:
                        logger.warning("Error adding emi_target to daily_targets: %s", e)

                # Ensure milestone_checkpoints table exists for admin review sessions
                await conn.execute(text("""
                    CREATE TABLE IF NOT EXISTS milestone_checkpoints (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        month VARCHAR(7) NOT NULL,
                        employee_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
                        checkpoint_day INTEGER NOT NULL,
                        label VARCHAR(50) NOT NULL,
                        new_sales NUMERIC(15, 2) NOT NULL DEFAULT 0.0,
                        emi NUMERIC(15, 2) NOT NULL DEFAULT 0.0,
                        total_collection NUMERIC(15, 2) NOT NULL DEFAULT 0.0,
                        total_lead INTEGER NOT NULL DEFAULT 0,
                        fair_lead INTEGER NOT NULL DEFAULT 0,
                        fb_lead INTEGER NOT NULL DEFAULT 0,
                        hp INTEGER NOT NULL DEFAULT 0,
                        p INTEGER NOT NULL DEFAULT 0,
                        fup INTEGER NOT NULL DEFAULT 0,
                        outdoor_visits INTEGER NOT NULL DEFAULT 0,
                        indoor_cx INTEGER NOT NULL DEFAULT 0,
                        total_calls INTEGER NOT NULL DEFAULT 0,
                        sold_fair NUMERIC(15, 2) NOT NULL DEFAULT 0.0,
                        sold_fb NUMERIC(15, 2) NOT NULL DEFAULT 0.0,
                        sold_other NUMERIC(15, 2) NOT NULL DEFAULT 0.0,
                        gl VARCHAR(100),
                        hold NUMERIC(15, 2) NOT NULL DEFAULT 0.0,
                        cancel NUMERIC(15, 2) NOT NULL DEFAULT 0.0,
                        admin_notes TEXT,
                        updated_by_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
                        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                    )
                """))
                await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_mc_month ON milestone_checkpoints(month)"))
                await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_mc_emp ON milestone_checkpoints(employee_id)"))

                result_mc = await conn.execute(text("PRAGMA table_info(milestone_checkpoints)"))
                mc_cols = {row[1] for row in result_mc.fetchall()}
                for col_name, col_type in [
                    ("total_calls", "INTEGER DEFAULT 0"),
                    ("sold_fair", "NUMERIC(15, 2) DEFAULT 0.0"),
                    ("sold_fb", "NUMERIC(15, 2) DEFAULT 0.0"),
                    ("sold_other", "NUMERIC(15, 2) DEFAULT 0.0"),
                    ("gl", "VARCHAR(100)"),
                    ("hold", "NUMERIC(15, 2) DEFAULT 0.0"),
                    ("cancel", "NUMERIC(15, 2) DEFAULT 0.0"),
                ]:
                    if mc_cols and col_name not in mc_cols:
                        try:
                            await conn.execute(text(f"ALTER TABLE milestone_checkpoints ADD COLUMN {col_name} {col_type}"))
                        except Exception:
                            pass
                # Ensure outdoor_visit_logs table exists
                await conn.execute(text("""
                    CREATE TABLE IF NOT EXISTS outdoor_visit_logs (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        report_id INTEGER REFERENCES daily_activity_reports(id) ON DELETE CASCADE,
                        employee_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                        visit_date DATE NOT NULL,
                        visit_type VARCHAR(50) NOT NULL DEFAULT 'client_site',
                        title VARCHAR(255),
                        departure_time VARCHAR(20),
                        return_time VARCHAR(20),
                        duration_minutes INTEGER NOT NULL DEFAULT 0,
                        status VARCHAR(50) NOT NULL DEFAULT 'completed',
                        is_present BOOLEAN NOT NULL DEFAULT 1,
                        notes TEXT,
                        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                    )
                """))
                await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_ovl_date ON outdoor_visit_logs(visit_date)"))
                await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_ovl_emp ON outdoor_visit_logs(employee_id)"))
                await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_ovl_type ON outdoor_visit_logs(visit_type)"))
                ovl_cols = {row[1] for row in (await conn.execute(text("PRAGMA table_info(outdoor_visit_logs)"))).fetchall()}
                for col_def in (
                    "old_client_count INTEGER", "new_client_count INTEGER", "guest_count INTEGER",
                    "lead_id INTEGER REFERENCES leads(id) ON DELETE SET NULL", "purpose VARCHAR(20)",
                    "client_count INTEGER", "extra_client_count INTEGER", "extra_guest_count INTEGER",
                    "cancel_reason VARCHAR(100)",
                ):
                    if col_def.split()[0] not in ovl_cols:
                        await conn.execute(text(f"ALTER TABLE outdoor_visit_logs ADD COLUMN {col_def}"))

                # Ensure crm_phone_index table exists for high-speed lead deduplication
                await conn.execute(text("""
                    CREATE TABLE IF NOT EXISTS crm_phone_index (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        phone_normalized VARCHAR(20) NOT NULL UNIQUE,
                        phone_raw VARCHAR(50),
                        lead_id VARCHAR(50),
                        lead_name VARCHAR(200),
                        assigned_to VARCHAR(150),
                        status VARCHAR(100),
                        project VARCHAR(150),
                        source VARCHAR(100),
                        created_at_crm VARCHAR(50),
                        synced_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                    )
                """))
                await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_cpi_phone_norm ON crm_phone_index(phone_normalized)"))
        except Exception as exc:
            logger.warning("ensure_schema_updates sqlite warning: %s", exc)
    else:
        # PostgreSQL: execute each ALTER statement separately because asyncpg forbids multiple statements in one query
        pg_statements = [
            "ALTER TABLE sales_collection_entries ADD COLUMN IF NOT EXISTS customer_phone VARCHAR(50)",
            "ALTER TABLE sales_collection_entries ADD COLUMN IF NOT EXISTS expected_payment_date DATE",
            "ALTER TABLE sales_collection_entries ADD COLUMN IF NOT EXISTS commitment_percentage INTEGER",
            "ALTER TABLE sales_collection_entries ADD COLUMN IF NOT EXISTS reschedule_count INTEGER NOT NULL DEFAULT 0",
            "ALTER TABLE sales_collection_entries ADD COLUMN IF NOT EXISTS reschedule_history JSONB",
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS phone VARCHAR(50)",
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS designation VARCHAR(150)",
            """
            CREATE TABLE IF NOT EXISTS teams (
                id SERIAL PRIMARY KEY,
                name VARCHAR(100) NOT NULL UNIQUE,
                director_name VARCHAR(150),
                display_order INTEGER NOT NULL DEFAULT 0,
                is_active BOOLEAN NOT NULL DEFAULT TRUE,
                created_at TIMESTAMPTZ DEFAULT NOW(),
                updated_at TIMESTAMPTZ DEFAULT NOW()
            )
            """,
            "CREATE INDEX IF NOT EXISTS ix_teams_name ON teams(name)",
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS team_id INTEGER REFERENCES teams(id) ON DELETE SET NULL",
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS reporting_manager_id INTEGER REFERENCES users(id) ON DELETE SET NULL",
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS client_count INTEGER NOT NULL DEFAULT 0",
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS client_share_count INTEGER NOT NULL DEFAULT 0",
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS password_changed_at TIMESTAMPTZ",
            "ALTER TABLE daily_activity_reports ADD COLUMN IF NOT EXISTS whatsapp_package_text_count INTEGER NOT NULL DEFAULT 0",
            "ALTER TABLE daily_activity_reports ADD COLUMN IF NOT EXISTS whatsapp_call_count INTEGER NOT NULL DEFAULT 0",
            """
            DO $$
            DECLARE
                v_gazi_group_id INTEGER;
                v_gazi_team_id INTEGER;
                v_hasib_group_id INTEGER;
                v_hasib_team_id INTEGER;
            BEGIN
                -- 1. Only seed default teams if teams table is completely empty
                IF NOT EXISTS (SELECT 1 FROM teams) THEN
                    INSERT INTO teams (name, director_name, display_order, is_active)
                    VALUES 
                        ('Gazi Sir Group', 'Gazi Sir', 1, TRUE),
                        ('Hasib Sir Group', 'Hasib Sir', 2, TRUE);
                END IF;

                -- 2. Safe auto-cleanup: If 'Gazi Sir Group' exists and duplicate 'Gazi Sir Team' exists
                SELECT id INTO v_gazi_group_id FROM teams WHERE name = 'Gazi Sir Group' LIMIT 1;
                SELECT id INTO v_gazi_team_id FROM teams WHERE name = 'Gazi Sir Team' LIMIT 1;
                IF v_gazi_group_id IS NOT NULL AND v_gazi_team_id IS NOT NULL THEN
                    UPDATE users SET team_id = v_gazi_group_id WHERE team_id = v_gazi_team_id;
                    DELETE FROM teams WHERE id = v_gazi_team_id;
                END IF;

                -- 3. Safe auto-cleanup: If 'Hasib Sir Group' exists and duplicate 'Hasib Sir Team' exists
                SELECT id INTO v_hasib_group_id FROM teams WHERE name = 'Hasib Sir Group' LIMIT 1;
                SELECT id INTO v_hasib_team_id FROM teams WHERE name = 'Hasib Sir Team' LIMIT 1;
                IF v_hasib_group_id IS NOT NULL AND v_hasib_team_id IS NOT NULL THEN
                    UPDATE users SET team_id = v_hasib_group_id WHERE team_id = v_hasib_team_id;
                    DELETE FROM teams WHERE id = v_hasib_team_id;
                END IF;
            END $$;
            """,
            "ALTER TABLE daily_targets ADD COLUMN IF NOT EXISTS emi_target NUMERIC(15, 2)",
            """
            CREATE TABLE IF NOT EXISTS milestone_checkpoints (
                id SERIAL PRIMARY KEY,
                month VARCHAR(7) NOT NULL,
                employee_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
                checkpoint_day INTEGER NOT NULL,
                label VARCHAR(50) NOT NULL,
                new_sales NUMERIC(15, 2) NOT NULL DEFAULT 0.0,
                emi NUMERIC(15, 2) NOT NULL DEFAULT 0.0,
                total_collection NUMERIC(15, 2) NOT NULL DEFAULT 0.0,
                total_lead INTEGER NOT NULL DEFAULT 0,
                fair_lead INTEGER NOT NULL DEFAULT 0,
                fb_lead INTEGER NOT NULL DEFAULT 0,
                hp INTEGER NOT NULL DEFAULT 0,
                p INTEGER NOT NULL DEFAULT 0,
                fup INTEGER NOT NULL DEFAULT 0,
                outdoor_visits INTEGER NOT NULL DEFAULT 0,
                indoor_cx INTEGER NOT NULL DEFAULT 0,
                total_calls INTEGER NOT NULL DEFAULT 0,
                sold_fair NUMERIC(15, 2) NOT NULL DEFAULT 0.0,
                sold_fb NUMERIC(15, 2) NOT NULL DEFAULT 0.0,
                sold_other NUMERIC(15, 2) NOT NULL DEFAULT 0.0,
                gl VARCHAR(100),
                hold NUMERIC(15, 2) NOT NULL DEFAULT 0.0,
                cancel NUMERIC(15, 2) NOT NULL DEFAULT 0.0,
                admin_notes TEXT,
                updated_by_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
                created_at TIMESTAMPTZ DEFAULT NOW(),
                updated_at TIMESTAMPTZ DEFAULT NOW()
            )
            """,
            "CREATE INDEX IF NOT EXISTS ix_mc_month ON milestone_checkpoints(month)",
            "CREATE INDEX IF NOT EXISTS ix_mc_emp ON milestone_checkpoints(employee_id)",
            "ALTER TABLE milestone_checkpoints ADD COLUMN IF NOT EXISTS total_calls INTEGER NOT NULL DEFAULT 0",
            "ALTER TABLE milestone_checkpoints ADD COLUMN IF NOT EXISTS sold_fair NUMERIC(15, 2) NOT NULL DEFAULT 0.0",
            "ALTER TABLE milestone_checkpoints ADD COLUMN IF NOT EXISTS sold_fb NUMERIC(15, 2) NOT NULL DEFAULT 0.0",
            "ALTER TABLE milestone_checkpoints ADD COLUMN IF NOT EXISTS sold_other NUMERIC(15, 2) NOT NULL DEFAULT 0.0",
            "ALTER TABLE milestone_checkpoints ADD COLUMN IF NOT EXISTS gl VARCHAR(100)",
            "ALTER TABLE milestone_checkpoints ADD COLUMN IF NOT EXISTS hold NUMERIC(15, 2) NOT NULL DEFAULT 0.0",
            "ALTER TABLE milestone_checkpoints ADD COLUMN IF NOT EXISTS cancel NUMERIC(15, 2) NOT NULL DEFAULT 0.0",
            """
            DO $$
            BEGIN
                ALTER TYPE userrole ADD VALUE IF NOT EXISTS 'tl';
                ALTER TYPE userrole ADD VALUE IF NOT EXISTS 'co';
                ALTER TYPE userrole ADD VALUE IF NOT EXISTS 'TL';
                ALTER TYPE userrole ADD VALUE IF NOT EXISTS 'CO';
                ALTER TYPE userrole ADD VALUE IF NOT EXISTS 'admin';
                ALTER TYPE userrole ADD VALUE IF NOT EXISTS 'ADMIN';
                ALTER TYPE userrole ADD VALUE IF NOT EXISTS 'sub_admin';
                ALTER TYPE userrole ADD VALUE IF NOT EXISTS 'SUB_ADMIN';
                ALTER TYPE userrole ADD VALUE IF NOT EXISTS 'employee';
                ALTER TYPE userrole ADD VALUE IF NOT EXISTS 'EMPLOYEE';
            EXCEPTION
                WHEN undefined_object THEN NULL;
            END $$;
            """,
            """
            DO $$
            BEGIN
                ALTER TABLE daily_activity_reports DROP CONSTRAINT IF EXISTS daily_activity_reports_employee_id_fkey;
                ALTER TABLE daily_activity_reports ADD CONSTRAINT daily_activity_reports_employee_id_fkey 
                    FOREIGN KEY (employee_id) REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE;

                ALTER TABLE daily_targets DROP CONSTRAINT IF EXISTS daily_targets_employee_id_fkey;
                ALTER TABLE daily_targets ADD CONSTRAINT daily_targets_employee_id_fkey 
                    FOREIGN KEY (employee_id) REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE;

                ALTER TABLE notices DROP CONSTRAINT IF EXISTS notices_created_by_id_fkey;
                ALTER TABLE notices ADD CONSTRAINT notices_created_by_id_fkey 
                    FOREIGN KEY (created_by_id) REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE;

                ALTER TABLE notices DROP CONSTRAINT IF EXISTS notices_approved_by_id_fkey;
                ALTER TABLE notices ADD CONSTRAINT notices_approved_by_id_fkey 
                    FOREIGN KEY (approved_by_id) REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE;
            EXCEPTION
                WHEN OTHERS THEN NULL;
            END $$;
            """,
            """
            DO $$
            BEGIN
                IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'leads') THEN
                    ALTER TABLE leads ADD COLUMN IF NOT EXISTS delegated_to_id INTEGER REFERENCES users(id) ON DELETE SET NULL;
                    ALTER TABLE leads ADD COLUMN IF NOT EXISTS delegated_at TIMESTAMP WITH TIME ZONE;
                    ALTER TABLE leads ADD COLUMN IF NOT EXISTS delegation_notes VARCHAR(255);
                    CREATE INDEX IF NOT EXISTS ix_leads_delegated_to_id ON leads(delegated_to_id);
                END IF;
            EXCEPTION
                WHEN OTHERS THEN NULL;
            END $$;
            """,
        ]

        for stmt_str in pg_statements:
            try:
                async with engine.begin() as conn:
                    await conn.execute(text(stmt_str.strip()))
            except Exception as e:
                logger.warning("Postgres schema update step error (non-fatal): %s -> %s", stmt_str[:60], e)

    # Clean up any empty draft reports mistakenly created for administrator accounts
    try:
        async with engine.begin() as conn:
            await conn.execute(text("""
                DELETE FROM daily_activity_reports
                WHERE employee_id IN (
                    SELECT id FROM users 
                    WHERE LOWER(CAST(role AS TEXT)) IN ('admin', 'sub_admin')
                       OR LOWER(username) IN ('admin', 'sunsetadmin')
                )
            """))
    except Exception as e:
        logger.debug("Admin draft reports cleanup info: %s", e)

    # Seed default KPI rules in app_settings if not present
    try:
        async with engine.begin() as conn:
            for key, val, desc in [
                ("indoor_cx_call_credit", "30", "Calls deducted from target per indoor CX meeting"),
                ("outdoor_visit_call_credit", "60", "Calls deducted from target per outdoor visit"),
            ]:
                check_stmt = text("SELECT id FROM app_settings WHERE namespace = 'kpi_rules' AND key = :key")
                res = await conn.execute(check_stmt, {"key": key})
                if not res.fetchone():
                    ins_stmt = text("""
                        INSERT INTO app_settings (namespace, key, value, description)
                        VALUES ('kpi_rules', :key, :value, :desc)
                    """)
                    await conn.execute(ins_stmt, {"key": key, "value": val, "desc": desc})
                    logger.info("Initialized default KPI rule: %s = %s", key, val)

            # Auto-update legacy defaults (35 -> 30, 70 -> 60)
            await conn.execute(text("""
                UPDATE app_settings SET value = '30', description = 'Calls deducted from target per indoor CX meeting'
                WHERE namespace = 'kpi_rules' AND key = 'indoor_cx_call_credit' AND value = '35'
            """))
            await conn.execute(text("""
                UPDATE app_settings SET value = '60', description = 'Calls deducted from target per outdoor visit'
                WHERE namespace = 'kpi_rules' AND key = 'outdoor_visit_call_credit' AND value = '70'
            """))
    except Exception as e:
        logger.warning("Could not seed app_settings kpi_rules: %s", e)

    # ── Ensure leads and lead_call_logs tables exist ──────────────────────────
    try:
        async with engine.begin() as conn:
            if is_sqlite:
                await conn.execute(text("""
                    CREATE TABLE IF NOT EXISTS leads (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        name VARCHAR(200) NOT NULL,
                        phone VARCHAR(50) NOT NULL,
                        source VARCHAR(50) NOT NULL DEFAULT 'cold_lead',
                        status VARCHAR(20) NOT NULL DEFAULT 'fup',
                        assigned_to_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                        created_by_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
                        lead_date DATE NOT NULL,
                        last_called_at TIMESTAMP,
                        total_calls_count INTEGER NOT NULL DEFAULT 0,
                        notes TEXT,
                        is_active BOOLEAN NOT NULL DEFAULT 1,
                        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                        updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
                    );
                """))
                await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_leads_assigned_to_id ON leads(assigned_to_id);"))
                await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_leads_source ON leads(source);"))
                await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_leads_status ON leads(status);"))
                await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_leads_lead_date ON leads(lead_date);"))

                await conn.execute(text("""
                    CREATE TABLE IF NOT EXISTS lead_call_logs (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
                        caller_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                        from_status VARCHAR(20),
                        to_status VARCHAR(20) NOT NULL,
                        called_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                        call_duration_seconds INTEGER,
                        notes TEXT
                    );
                """))
                await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_lead_call_logs_lead_id ON lead_call_logs(lead_id);"))
                await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_lead_call_logs_caller_id ON lead_call_logs(caller_id);"))

                # Ensure delegation & onboarding columns exist on leads (SQLite)
                res_lead_cols = await conn.execute(text("PRAGMA table_info(leads)"))
                lead_cols = {row[1] for row in res_lead_cols.fetchall()}
                if lead_cols:
                    if "delegated_to_id" not in lead_cols:
                        await conn.execute(text("ALTER TABLE leads ADD COLUMN delegated_to_id INTEGER REFERENCES users(id) ON DELETE SET NULL;"))
                        await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_leads_delegated_to_id ON leads(delegated_to_id);"))
                    if "delegated_at" not in lead_cols:
                        await conn.execute(text("ALTER TABLE leads ADD COLUMN delegated_at TIMESTAMP;"))
                    if "delegation_notes" not in lead_cols:
                        await conn.execute(text("ALTER TABLE leads ADD COLUMN delegation_notes VARCHAR(255);"))
                    if "is_onboarded" not in lead_cols:
                        await conn.execute(text("ALTER TABLE leads ADD COLUMN is_onboarded BOOLEAN NOT NULL DEFAULT 0;"))
                        await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_leads_is_onboarded ON leads(is_onboarded);"))
                    if "onboarded_at" not in lead_cols:
                        await conn.execute(text("ALTER TABLE leads ADD COLUMN onboarded_at TIMESTAMP;"))
                    if "onboarded_by_id" not in lead_cols:
                        await conn.execute(text("ALTER TABLE leads ADD COLUMN onboarded_by_id INTEGER REFERENCES users(id) ON DELETE SET NULL;"))
                        await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_leads_onboarded_by_id ON leads(onboarded_by_id);"))
                    if "onboard_response" not in lead_cols:
                        await conn.execute(text("ALTER TABLE leads ADD COLUMN onboard_response TEXT;"))
            else:
                await conn.execute(text("""
                    CREATE TABLE IF NOT EXISTS leads (
                        id SERIAL PRIMARY KEY,
                        name VARCHAR(200) NOT NULL,
                        phone VARCHAR(50) NOT NULL,
                        source VARCHAR(50) NOT NULL DEFAULT 'cold_lead',
                        status VARCHAR(20) NOT NULL DEFAULT 'fup',
                        assigned_to_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                        created_by_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
                        delegated_to_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
                        delegated_at TIMESTAMP WITH TIME ZONE,
                        delegation_notes VARCHAR(255),
                        is_onboarded BOOLEAN NOT NULL DEFAULT FALSE,
                        onboarded_at TIMESTAMP WITH TIME ZONE,
                        onboarded_by_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
                        onboard_response TEXT,
                        lead_date DATE NOT NULL,
                        last_called_at TIMESTAMP WITH TIME ZONE,
                        total_calls_count INTEGER NOT NULL DEFAULT 0,
                        notes TEXT,
                        is_active BOOLEAN NOT NULL DEFAULT TRUE,
                        created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
                        updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
                    );
                """))
                # Ensure delegation & onboarding columns exist on already-created leads table (Postgres) FIRST before creating indexes
                await conn.execute(text("ALTER TABLE leads ADD COLUMN IF NOT EXISTS delegated_to_id INTEGER REFERENCES users(id) ON DELETE SET NULL;"))
                await conn.execute(text("ALTER TABLE leads ADD COLUMN IF NOT EXISTS delegated_at TIMESTAMP WITH TIME ZONE;"))
                await conn.execute(text("ALTER TABLE leads ADD COLUMN IF NOT EXISTS delegation_notes VARCHAR(255);"))
                await conn.execute(text("ALTER TABLE leads ADD COLUMN IF NOT EXISTS is_onboarded BOOLEAN NOT NULL DEFAULT FALSE;"))
                await conn.execute(text("ALTER TABLE leads ADD COLUMN IF NOT EXISTS onboarded_at TIMESTAMP WITH TIME ZONE;"))
                await conn.execute(text("ALTER TABLE leads ADD COLUMN IF NOT EXISTS onboarded_by_id INTEGER REFERENCES users(id) ON DELETE SET NULL;"))
                await conn.execute(text("ALTER TABLE leads ADD COLUMN IF NOT EXISTS onboard_response TEXT;"))

                await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_leads_assigned_to_id ON leads(assigned_to_id);"))
                await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_leads_source ON leads(source);"))
                await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_leads_status ON leads(status);"))
                await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_leads_lead_date ON leads(lead_date);"))
                await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_leads_delegated_to_id ON leads(delegated_to_id);"))
                await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_leads_is_onboarded ON leads(is_onboarded);"))
                await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_leads_onboarded_by_id ON leads(onboarded_by_id);"))

                await conn.execute(text("""
                    CREATE TABLE IF NOT EXISTS lead_call_logs (
                        id SERIAL PRIMARY KEY,
                        lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
                        caller_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                        from_status VARCHAR(20),
                        to_status VARCHAR(20) NOT NULL,
                        called_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
                        call_duration_seconds INTEGER,
                        notes TEXT
                    );
                """))
                await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_lead_call_logs_lead_id ON lead_call_logs(lead_id);"))
                await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_lead_call_logs_caller_id ON lead_call_logs(caller_id);"))

                await conn.execute(text("""
                    CREATE TABLE IF NOT EXISTS lead_transfer_logs (
                        id SERIAL PRIMARY KEY,
                        lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
                        from_employee_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                        to_employee_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                        transferred_by_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                        lead_status_at_transfer VARCHAR(20),
                        reason VARCHAR(255),
                        transferred_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
                    );
                """))
                await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_lead_transfer_logs_lead_id ON lead_transfer_logs(lead_id);"))
                await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_lead_transfer_logs_from_id ON lead_transfer_logs(from_employee_id);"))
                await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_lead_transfer_logs_to_id ON lead_transfer_logs(to_employee_id);"))
                await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_lead_transfer_logs_by_id ON lead_transfer_logs(transferred_by_id);"))
                await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_lead_transfer_logs_at ON lead_transfer_logs(transferred_at);"))

                await conn.execute(text("""
                    CREATE TABLE IF NOT EXISTS outdoor_visit_logs (
                        id SERIAL PRIMARY KEY,
                        report_id INTEGER REFERENCES daily_activity_reports(id) ON DELETE CASCADE,
                        employee_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                        visit_date DATE NOT NULL,
                        visit_type VARCHAR(50) NOT NULL DEFAULT 'client_site',
                        title VARCHAR(255),
                        departure_time VARCHAR(20),
                        return_time VARCHAR(20),
                        duration_minutes INTEGER NOT NULL DEFAULT 0,
                        status VARCHAR(50) NOT NULL DEFAULT 'completed',
                        is_present BOOLEAN NOT NULL DEFAULT TRUE,
                        notes TEXT,
                        created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
                        updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
                    );
                """))
                await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_ovl_date ON outdoor_visit_logs(visit_date);"))
                await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_ovl_emp ON outdoor_visit_logs(employee_id);"))
                await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_ovl_type ON outdoor_visit_logs(visit_type);"))
                for col_def in (
                    "old_client_count INTEGER", "new_client_count INTEGER", "guest_count INTEGER",
                    "lead_id INTEGER REFERENCES leads(id) ON DELETE SET NULL", "purpose VARCHAR(20)",
                    "client_count INTEGER", "extra_client_count INTEGER", "extra_guest_count INTEGER",
                    "cancel_reason VARCHAR(100)",
                ):
                    await conn.execute(text(f"ALTER TABLE outdoor_visit_logs ADD COLUMN IF NOT EXISTS {col_def};"))
                await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_ovl_lead ON outdoor_visit_logs(lead_id);"))

                # Ensure crm_phone_index exists in PostgreSQL
                await conn.execute(text("""
                    CREATE TABLE IF NOT EXISTS crm_phone_index (
                        id SERIAL PRIMARY KEY,
                        phone_normalized VARCHAR(20) NOT NULL UNIQUE,
                        phone_raw VARCHAR(50),
                        lead_id VARCHAR(50),
                        lead_name VARCHAR(200),
                        assigned_to VARCHAR(150),
                        status VARCHAR(100),
                        project VARCHAR(150),
                        source VARCHAR(100),
                        created_at_crm VARCHAR(50),
                        synced_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
                    );
                """))
                await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_cpi_phone_norm ON crm_phone_index(phone_normalized);"))
    except Exception as e:
        logger.warning("Could not ensure leads tables: %s", e)

    # Monthly Tracker (scorecard) admin-input tables — created from the ORM models
    # so the same DDL works on SQLite and PostgreSQL.
    try:
        from app.models.scorecard import (
            ScorecardCheckpointInput,
            ScorecardClientPlanInput,
            ScorecardMonthlyInput,
        )

        scorecard_tables = [
            ScorecardMonthlyInput.__table__,
            ScorecardCheckpointInput.__table__,
            ScorecardClientPlanInput.__table__,
        ]
        async with engine.begin() as conn:
            await conn.run_sync(
                lambda sync_conn: ScorecardMonthlyInput.metadata.create_all(
                    sync_conn, tables=scorecard_tables, checkfirst=True
                )
            )
    except Exception as e:
        logger.warning("Could not ensure scorecard tables: %s", e)

    # Sunset Android app upload tables
    try:
        from app.models.app_activity import AppCallRecord, AppDevice, AppUsageDaily

        app_tables = [AppDevice.__table__, AppCallRecord.__table__, AppUsageDaily.__table__]
        async with engine.begin() as conn:
            await conn.run_sync(
                lambda sync_conn: AppDevice.metadata.create_all(sync_conn, tables=app_tables, checkfirst=True)
            )
    except Exception as e:
        logger.warning("Could not ensure app activity tables: %s", e)

    # Fairs (admin) and leads.fair_id
    try:
        from app.models.fair import Fair

        async with engine.begin() as conn:
            await conn.run_sync(lambda sync_conn: Fair.metadata.create_all(sync_conn, tables=[Fair.__table__], checkfirst=True))
            if is_sqlite:
                lead_cols = {row[1] for row in (await conn.execute(text("PRAGMA table_info(leads)"))).fetchall()}
                if lead_cols and "fair_id" not in lead_cols:
                    await conn.execute(text("ALTER TABLE leads ADD COLUMN fair_id INTEGER REFERENCES fairs(id) ON DELETE SET NULL"))
            else:
                await conn.execute(text("ALTER TABLE leads ADD COLUMN IF NOT EXISTS fair_id INTEGER REFERENCES fairs(id) ON DELETE SET NULL;"))
            await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_leads_fair_id ON leads(fair_id)"))
    except Exception as e:
        logger.warning("Could not ensure fairs table / leads.fair_id: %s", e)

    # Sunset CRM New Assignment leads: CRM link and the details shown on the lead card
    try:
        crm_cols = {
            "crm_lead_id": "VARCHAR(64)",
            "crm_lead_code": "VARCHAR(50)",
            "crm_source": "VARCHAR(100)",
            "crm_project": "VARCHAR(150)",
            "crm_area": "VARCHAR(150)",
            "crm_sr_job_id": "VARCHAR(30)",
            "crm_hidden": "BOOLEAN NOT NULL DEFAULT FALSE",
        }
        async with engine.begin() as conn:
            if is_sqlite:
                lead_cols = {row[1] for row in (await conn.execute(text("PRAGMA table_info(leads)"))).fetchall()}
                for col, typ in crm_cols.items():
                    if lead_cols and col not in lead_cols:
                        await conn.execute(text(f"ALTER TABLE leads ADD COLUMN {col} {typ.replace('FALSE', '0')}"))
            else:
                for col, typ in crm_cols.items():
                    await conn.execute(text(f"ALTER TABLE leads ADD COLUMN IF NOT EXISTS {col} {typ};"))
            await conn.execute(text("CREATE UNIQUE INDEX IF NOT EXISTS ix_leads_crm_lead_id ON leads(crm_lead_id)"))
    except Exception as e:
        logger.warning("Could not ensure leads CRM columns: %s", e)

    # Lead Exchange + Junk: lead columns, users.joining_date, lead_exchanges table
    try:
        from app.models.lead import LeadExchange

        lead_cols_x = {
            "exchange_first_at": "TIMESTAMP WITH TIME ZONE",
            "exchange_assigned_at": "TIMESTAMP WITH TIME ZONE",
            "exchange_count": "INTEGER NOT NULL DEFAULT 0",
            "junk_at": "TIMESTAMP WITH TIME ZONE",
            "junk_given_at": "TIMESTAMP WITH TIME ZONE",
            "ni_marked_at": "TIMESTAMP WITH TIME ZONE",
            # Deed request to the CR portal
            "deed_requested_at": "TIMESTAMP WITH TIME ZONE",
            "deed_requested_by_id": "INTEGER REFERENCES users(id) ON DELETE SET NULL",
            "deed_request_note": "TEXT",
            "deed_request_response": "TEXT",
        }
        async with engine.begin() as conn:
            if is_sqlite:
                have = {row[1] for row in (await conn.execute(text("PRAGMA table_info(leads)"))).fetchall()}
                for col, typ in lead_cols_x.items():
                    if have and col not in have:
                        await conn.execute(text(f"ALTER TABLE leads ADD COLUMN {col} {typ.replace(' WITH TIME ZONE', '').replace(' ON DELETE SET NULL', '')}"))
                ucols = {row[1] for row in (await conn.execute(text("PRAGMA table_info(users)"))).fetchall()}
                if ucols and "joining_date" not in ucols:
                    await conn.execute(text("ALTER TABLE users ADD COLUMN joining_date DATE"))
            else:
                for col, typ in lead_cols_x.items():
                    await conn.execute(text(f"ALTER TABLE leads ADD COLUMN IF NOT EXISTS {col} {typ};"))
                await conn.execute(text("ALTER TABLE users ADD COLUMN IF NOT EXISTS joining_date DATE;"))
            await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_leads_exchange_assigned_at ON leads(exchange_assigned_at)"))
            await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_leads_junk_at ON leads(junk_at)"))
            await conn.run_sync(
                lambda sync_conn: LeadExchange.metadata.create_all(
                    sync_conn, tables=[LeadExchange.__table__], checkfirst=True
                )
            )
    except Exception as e:
        logger.warning("Could not ensure Lead Exchange columns: %s", e)

    # Sales & Collection entries entered by customer (lead)
    try:
        async with engine.begin() as conn:
            if is_sqlite:
                have = {row[1] for row in (await conn.execute(text("PRAGMA table_info(sales_collection_entries)"))).fetchall()}
                if have and "lead_id" not in have:
                    await conn.execute(text("ALTER TABLE sales_collection_entries ADD COLUMN lead_id INTEGER REFERENCES leads(id)"))
            else:
                await conn.execute(text(
                    "ALTER TABLE sales_collection_entries ADD COLUMN IF NOT EXISTS lead_id INTEGER "
                    "REFERENCES leads(id) ON DELETE SET NULL;"
                ))
            await conn.execute(text(
                "CREATE INDEX IF NOT EXISTS ix_sales_collection_entries_lead_id ON sales_collection_entries(lead_id)"
            ))
    except Exception as e:
        logger.warning("Could not ensure sales_collection_entries.lead_id: %s", e)

    # Fairs from the Sunset CRM: CRM id and the fair's description
    try:
        fair_cols = {"description": "TEXT", "crm_id": "VARCHAR(64)", "crm_removed_at": "TIMESTAMP WITH TIME ZONE"}
        async with engine.begin() as conn:
            if is_sqlite:
                have = {row[1] for row in (await conn.execute(text("PRAGMA table_info(fairs)"))).fetchall()}
                for col, typ in fair_cols.items():
                    if have and col not in have:
                        await conn.execute(text(f"ALTER TABLE fairs ADD COLUMN {col} {typ}"))
            else:
                for col, typ in fair_cols.items():
                    await conn.execute(text(f"ALTER TABLE fairs ADD COLUMN IF NOT EXISTS {col} {typ};"))
            await conn.execute(text("CREATE UNIQUE INDEX IF NOT EXISTS ix_fairs_crm_id ON fairs(crm_id)"))
    except Exception as e:
        logger.warning("Could not ensure fairs CRM columns: %s", e)

    # Tokens for outside services (Sunset CRM), saved from Settings
    try:
        from app.models.integration_secret import IntegrationSecret

        async with engine.begin() as conn:
            await conn.run_sync(
                lambda sync_conn: IntegrationSecret.metadata.create_all(
                    sync_conn, tables=[IntegrationSecret.__table__], checkfirst=True
                )
            )
    except Exception as e:
        logger.warning("Could not ensure integration_secrets table: %s", e)
