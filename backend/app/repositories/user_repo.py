"""UserRepository — database access for User model."""
from __future__ import annotations

from typing import Optional, Sequence

from sqlalchemy import select
from sqlalchemy.orm import selectinload
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.user import User, UserRole


class UserRepository:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    async def get_by_id(self, user_id: int) -> Optional[User]:
        result = await self.db.execute(
            select(User)
            .options(selectinload(User.team), selectinload(User.reporting_manager))
            .where(User.id == user_id)
        )
        return result.scalar_one_or_none()

    async def get_by_username(self, username: str) -> Optional[User]:
        result = await self.db.execute(
            select(User).where(User.username == username)
        )
        return result.scalar_one_or_none()

    async def get_by_email(self, email: str) -> Optional[User]:
        result = await self.db.execute(select(User).where(User.email == email))
        return result.scalar_one_or_none()

    async def get_by_username_or_email(self, login: str) -> Optional[User]:
        """Look up by username, email, or employee ID — used for login."""
        clean = login.strip()
        if not clean:
            return None

        # 1. First priority: Exact match on username or email
        result = await self.db.execute(
            select(User).where(
                (User.username == clean) | (User.email == clean.lower())
            )
        )
        user = result.scalar_one_or_none()
        if user:
            return user

        # 2. Case-insensitive match on username or email
        result = await self.db.execute(
            select(User).where(
                (User.username.ilike(clean)) | (User.email.ilike(clean))
            )
        )
        user = result.scalar_one_or_none()
        if user:
            return user

        # 3. Employee ID match (numeric e.g. "20260001", or formatted "EMP-20260001", "#20260001")
        import re
        from sqlalchemy import or_

        num_id: Optional[int] = None
        if clean.isdigit():
            num_id = int(clean)
        elif re.match(r"^(emp[-_ ]|#)\d+$", clean, flags=re.IGNORECASE):
            extracted = re.sub(r"^(emp[-_ ]|#)", "", clean, flags=re.IGNORECASE).strip()
            if extracted.isdigit():
                num_id = int(extracted)

        if num_id is not None:
            id_conditions = [User.id == num_id]
            # If 8-digit year format (e.g. 20260001), also allow matching legacy row where id == 1
            if 20000000 <= num_id < 30000000:
                legacy_seq = num_id % 10000
                if legacy_seq > 0:
                    id_conditions.append(User.id == legacy_seq)

            result = await self.db.execute(
                select(User).where(or_(*id_conditions)).order_by(User.id.desc())
            )
            return result.scalars().first()

        return None

    async def list_all(
        self,
        role: Optional[UserRole] = None,
        is_active: Optional[bool] = None,
        search: Optional[str] = None,
        skip: int = 0,
        limit: int = 500,
    ) -> Sequence[User]:
        stmt = select(User)
        if role is not None:
            stmt = stmt.where(User.role == role)
        if is_active is not None:
            stmt = stmt.where(User.is_active == is_active)
        if search and search.strip():
            pattern = f"%{search.strip()}%"
            stmt = stmt.where(
                (User.full_name.ilike(pattern))
                | (User.username.ilike(pattern))
                | (User.email.ilike(pattern))
                | (User.phone.ilike(pattern))
                | (User.designation.ilike(pattern))
            )
        stmt = stmt.offset(skip).limit(limit).order_by(User.id)
        result = await self.db.execute(stmt)
        return result.scalars().all()

    async def count_all(
        self,
        role: Optional[UserRole] = None,
        is_active: Optional[bool] = None,
        search: Optional[str] = None,
    ) -> int:
        from sqlalchemy import func
        stmt = select(func.count(User.id))
        if role is not None:
            stmt = stmt.where(User.role == role)
        if is_active is not None:
            stmt = stmt.where(User.is_active == is_active)
        if search and search.strip():
            pattern = f"%{search.strip()}%"
            stmt = stmt.where(
                (User.full_name.ilike(pattern))
                | (User.username.ilike(pattern))
                | (User.email.ilike(pattern))
                | (User.phone.ilike(pattern))
                | (User.designation.ilike(pattern))
            )
        result = await self.db.execute(stmt)
        return result.scalar_one()

    async def get_next_employee_id(self) -> int:
        """
        Generate year-based numeric employee ID with 4 digits after the year: YYYY0001, YYYY0002, etc. (e.g. 20260001).
        Automatically updates year when calendar year changes (e.g. 20260001 -> 20270001 in 2027).
        """
        from datetime import datetime, timezone, timedelta
        from sqlalchemy import func

        # Business timezone: Asia/Dhaka is UTC+6
        dhaka_year = (datetime.now(timezone.utc) + timedelta(hours=6)).year
        base_id = dhaka_year * 10000  # e.g. 20260000
        max_id_limit = (dhaka_year + 1) * 10000  # e.g. 20270000

        # Find maximum existing ID in this year's 8-digit range (e.g. 20260001 - 20269999)
        stmt = select(func.max(User.id)).where(
            User.id >= base_id,
            User.id < max_id_limit,
        )
        res = await self.db.execute(stmt)
        max_id = res.scalar_one_or_none()

        if max_id is not None and max_id >= (base_id + 1):
            return max_id + 1

        # Check existing 7-digit IDs from old 3-digit scheme (e.g. 2026001 - 2026999)
        old_base_id = dhaka_year * 1000
        old_max_limit = (dhaka_year + 1) * 1000
        stmt_old = select(func.max(User.id)).where(
            User.id >= old_base_id,
            User.id < old_max_limit,
        )
        try:
            res_old = await self.db.execute(stmt_old)
            old_max = res_old.scalar_one_or_none()
        except Exception:
            old_max = None

        if old_max is not None and old_max >= (old_base_id + 1):
            seq = old_max - old_base_id
            return base_id + seq + 1

        # Check legacy short IDs (< 100000) created in the current year
        year_start = datetime(dhaka_year, 1, 1)
        year_end = datetime(dhaka_year + 1, 1, 1)
        stmt_legacy = select(func.max(User.id)).where(
            User.id < 100000,
            User.created_at >= year_start,
            User.created_at < year_end,
        )
        try:
            res_legacy = await self.db.execute(stmt_legacy)
            legacy_max = res_legacy.scalar_one_or_none()
        except Exception:
            legacy_max = None

        legacy_seq = legacy_max if legacy_max and legacy_max > 0 else 0
        return base_id + legacy_seq + 1

    async def create(self, user: User) -> User:
        if not user.id:
            user.id = await self.get_next_employee_id()
        self.db.add(user)
        await self.db.flush()
        await self.db.refresh(user)
        return user

    async def update(self, user: User) -> User:
        self.db.add(user)
        await self.db.flush()
        res = await self.db.execute(
            select(User)
            .options(selectinload(User.team), selectinload(User.reporting_manager))
            .where(User.id == user.id)
        )
        return res.scalar_one()

    async def change_employee_id(self, old_id: int, new_id: int) -> User:
        """
        Safely update an employee's numeric ID from old_id to new_id,
        updating all referencing records (reports, targets, notices) in sync.
        """
        from sqlalchemy import text
        from app.core.config import settings

        user = await self.get_by_id(old_id)
        if not user:
            raise ValueError(f"User {old_id} not found")

        # Double check new_id does not exist
        existing = await self.get_by_id(new_id)
        if existing and existing.id != old_id:
            raise ValueError(f"Employee ID {new_id} is already in use by {existing.full_name}")

        is_sqlite = settings.is_sqlite
        if is_sqlite:
            await self.db.execute(text("PRAGMA foreign_keys = OFF;"))
            try:
                sqlite_updates = [
                    "UPDATE users SET id = :new_id WHERE id = :old_id",
                    "UPDATE users SET reporting_manager_id = :new_id WHERE reporting_manager_id = :old_id",
                    "UPDATE daily_activity_reports SET employee_id = :new_id WHERE employee_id = :old_id",
                    "UPDATE daily_targets SET employee_id = :new_id WHERE employee_id = :old_id",
                    "UPDATE notices SET created_by_id = :new_id WHERE created_by_id = :old_id",
                    "UPDATE notices SET approved_by_id = :new_id WHERE approved_by_id = :old_id",
                    "UPDATE leads SET assigned_to_id = :new_id WHERE assigned_to_id = :old_id",
                    "UPDATE leads SET created_by_id = :new_id WHERE created_by_id = :old_id",
                    "UPDATE leads SET delegated_to_id = :new_id WHERE delegated_to_id = :old_id",
                    "UPDATE leads SET onboarded_by_id = :new_id WHERE onboarded_by_id = :old_id",
                    "UPDATE lead_call_logs SET caller_id = :new_id WHERE caller_id = :old_id",
                    "UPDATE lead_transfer_logs SET from_employee_id = :new_id WHERE from_employee_id = :old_id",
                    "UPDATE lead_transfer_logs SET to_employee_id = :new_id WHERE to_employee_id = :old_id",
                    "UPDATE lead_transfer_logs SET transferred_by_id = :new_id WHERE transferred_by_id = :old_id",
                    "UPDATE milestone_checkpoints SET employee_id = :new_id WHERE employee_id = :old_id",
                    "UPDATE milestone_checkpoints SET updated_by_id = :new_id WHERE updated_by_id = :old_id",
                    "UPDATE outdoor_visit_logs SET employee_id = :new_id WHERE employee_id = :old_id",
                ]
                for sql in sqlite_updates:
                    await self.db.execute(text(sql), {"new_id": new_id, "old_id": old_id})
                await self.db.flush()
            finally:
                await self.db.execute(text("PRAGMA foreign_keys = ON;"))
        else:
            try:
                await self.db.execute(
                    text("UPDATE users SET id = :new_id WHERE id = :old_id"),
                    {"new_id": new_id, "old_id": old_id},
                )
                await self.db.flush()
            except Exception:
                await self.db.rollback()
                # Upgrade all foreign keys referencing users(id) (including reporting_manager_id,
                # leads, outdoor_visit_logs, etc.) to ON UPDATE CASCADE so ID updates cascade cleanly.
                await self.db.execute(text("""
                    DO $$
                    DECLARE
                        r RECORD;
                        del_action TEXT;
                    BEGIN
                        FOR r IN
                            SELECT
                                c.conname,
                                c.conrelid::regclass::text AS table_name,
                                a.attname AS column_name,
                                c.confdeltype
                            FROM pg_constraint c
                            JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY(c.conkey)
                            WHERE c.confrelid = 'users'::regclass
                              AND c.contype = 'f'
                              AND array_length(c.conkey, 1) = 1
                              AND c.confupdtype <> 'c'
                        LOOP
                            del_action := CASE r.confdeltype
                                WHEN 'c' THEN 'CASCADE'
                                WHEN 'n' THEN 'SET NULL'
                                WHEN 'd' THEN 'SET DEFAULT'
                                WHEN 'r' THEN 'RESTRICT'
                                ELSE 'NO ACTION'
                            END;

                            EXECUTE format(
                                'ALTER TABLE %s DROP CONSTRAINT IF EXISTS %I',
                                r.table_name,
                                r.conname
                            );
                            EXECUTE format(
                                'ALTER TABLE %s ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES users(id) ON DELETE %s ON UPDATE CASCADE',
                                r.table_name,
                                r.conname,
                                r.column_name,
                                del_action
                            );
                        END LOOP;
                    END $$;
                """))
                await self.db.execute(
                    text("UPDATE users SET id = :new_id WHERE id = :old_id"),
                    {"new_id": new_id, "old_id": old_id},
                )
                await self.db.flush()

        self.db.expire_all()
        updated_user = await self.get_by_id(new_id)
        if not updated_user:
            raise ValueError(f"User {new_id} could not be re-fetched after ID update")
        return updated_user

    async def delete(self, user: User) -> None:
        from app.models.report import DailyActivityReport
        from app.models.targets import DailyTargets

        # Cleanly delete all associated reports for this employee
        # (their call_entries, meeting_entries, and sales_collection_entries cascade automatically)
        reports_stmt = select(DailyActivityReport).where(DailyActivityReport.employee_id == user.id)
        reports_res = await self.db.execute(reports_stmt)
        reports = list(reports_res.scalars().all())
        for r in reports:
            await self.db.delete(r)

        # Cleanly delete associated targets for this employee
        targets_stmt = select(DailyTargets).where(DailyTargets.employee_id == user.id)
        targets_res = await self.db.execute(targets_stmt)
        for t in list(targets_res.scalars().all()):
            await self.db.delete(t)

        await self.db.delete(user)
        await self.db.flush()
