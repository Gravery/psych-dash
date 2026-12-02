-- Esquema gerado pelo app no commit 27749eb (feriados (1.4.x)).
-- Extraído do histórico do git: o CREATE TABLE da época seguido dos ALTER TABLE
-- que o app rodava. Os ALTER de colunas que já existem falham e são ignorados,
-- como acontecia no app (o carregador dos testes reproduz isso).
    CREATE TABLE IF NOT EXISTS patients (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        phone TEXT,
        email TEXT,
        session_value REAL,
        status TEXT DEFAULT 'active',
        cpf TEXT,
        birth_date TEXT,
        address TEXT,
        deleted_at DATETIME,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        patient_id TEXT,
        start_time DATETIME,
        end_time DATETIME,
        status TEXT DEFAULT 'scheduled',
        payment_status TEXT DEFAULT 'pending',
        payment_value REAL,
        payment_method TEXT,
        notes TEXT,
        confirmed BOOLEAN DEFAULT 0,
        recurring_id TEXT,
        deleted_at DATETIME,
        FOREIGN KEY(patient_id) REFERENCES patients(id)
    );
    CREATE TABLE IF NOT EXISTS config (
        key TEXT PRIMARY KEY,
        value TEXT
    );
    CREATE TABLE IF NOT EXISTS medical_records (
        id TEXT PRIMARY KEY,
        patient_id TEXT,
        content TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        deleted_at DATETIME,
        FOREIGN KEY(patient_id) REFERENCES patients(id)
    );
    CREATE TABLE IF NOT EXISTS documents (
        id TEXT PRIMARY KEY,
        patient_id TEXT,
        name TEXT,
        path TEXT,
        category TEXT DEFAULT 'general',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        deleted_at DATETIME,
        FOREIGN KEY(patient_id) REFERENCES patients(id)
    );
    CREATE TABLE IF NOT EXISTS billing_reminders (
        id TEXT PRIMARY KEY,
        patient_id TEXT NOT NULL,
        due_date TEXT NOT NULL,
        amount REAL DEFAULT 0,
        status TEXT DEFAULT 'pending',
        payment_method TEXT,
        notes TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        paid_at DATETIME,
        deleted_at DATETIME,
        FOREIGN KEY(patient_id) REFERENCES patients(id)
    );
    CREATE TABLE IF NOT EXISTS custom_holidays (
        id TEXT PRIMARY KEY,
        date TEXT NOT NULL,
        name TEXT NOT NULL,
        type TEXT DEFAULT 'municipal',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

ALTER TABLE patients ADD COLUMN status TEXT DEFAULT 'active';
ALTER TABLE patients ADD COLUMN cpf TEXT;
ALTER TABLE patients ADD COLUMN birth_date TEXT;
ALTER TABLE patients ADD COLUMN address TEXT;
ALTER TABLE patients ADD COLUMN anamnesis TEXT;
ALTER TABLE patients ADD COLUMN deleted_at DATETIME;
ALTER TABLE documents ADD COLUMN category TEXT DEFAULT 'general';
ALTER TABLE sessions ADD COLUMN payment_value REAL;
ALTER TABLE sessions ADD COLUMN payment_method TEXT;
ALTER TABLE sessions ADD COLUMN notes TEXT;
ALTER TABLE sessions ADD COLUMN confirmed BOOLEAN DEFAULT 0;
ALTER TABLE sessions ADD COLUMN deleted_at DATETIME;
ALTER TABLE patients ADD COLUMN payer_name TEXT;
ALTER TABLE patients ADD COLUMN billing_cycle TEXT DEFAULT 'per_session';
ALTER TABLE patients ADD COLUMN billing_day INTEGER;
ALTER TABLE sessions ADD COLUMN type TEXT DEFAULT 'session';
ALTER TABLE sessions ADD COLUMN recurrence_period TEXT;
