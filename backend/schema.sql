-- ============================================================
-- THRM HRMS - MySQL Database Schema
-- Branch: employee-portal
-- Features: Employee Authentication, 1-Device Binding, 
--           Mandatory GPS Geofence (100-150m), Mobile Punch In/Out
-- ============================================================

CREATE DATABASE IF NOT EXISTS `thrm_hrms`
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE `thrm_hrms`;

-- 1. Registered Companies / Organizations
CREATE TABLE IF NOT EXISTS `companies` (
  `id` VARCHAR(36) PRIMARY KEY,
  `company_name` VARCHAR(150) NOT NULL,
  `company_code` VARCHAR(50) NOT NULL UNIQUE,
  `admin_email` VARCHAR(150) NOT NULL UNIQUE,
  `admin_name` VARCHAR(150) NOT NULL,
  `password_hash` VARCHAR(255) NULL,
  `pin_hash` VARCHAR(255) NULL,
  `phone` VARCHAR(20) NULL,
  `address` VARCHAR(255) NULL,
  `latitude` DECIMAL(10, 8) NULL,
  `longitude` DECIMAL(11, 8) NULL,
  `radius_meters` INT DEFAULT 150,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX `idx_company_code` (`company_code`),
  INDEX `idx_admin_email` (`admin_email`)
) ENGINE=InnoDB;

-- 2. Company Config & Workplace Policies (Geofence, Devices, Shifts, Leaves, WFH, Breaks)
CREATE TABLE IF NOT EXISTS `company_settings` (
  `id` VARCHAR(36) PRIMARY KEY,
  `company_id` VARCHAR(36) NOT NULL UNIQUE,
  `office_name` VARCHAR(150) NOT NULL DEFAULT 'Main Office',
  `office_address` VARCHAR(255) NOT NULL DEFAULT '',
  `latitude` DECIMAL(10, 8) NOT NULL DEFAULT 0.00000000,
  `longitude` DECIMAL(11, 8) NOT NULL DEFAULT 0.00000000,
  `geofence_radius_meters` INT NOT NULL DEFAULT 150,
  `max_devices_per_employee` INT NOT NULL DEFAULT 1,
  `allow_device_reset_by_employee` TINYINT(1) NOT NULL DEFAULT 0,
  `shift_start_time` TIME NOT NULL DEFAULT '09:30:00',
  `shift_end_time` TIME NOT NULL DEFAULT '18:30:00',
  `grace_period_minutes` INT NOT NULL DEFAULT 15,
  `max_breaks_per_day` INT NOT NULL DEFAULT 2,
  `max_break_minutes_total` INT NOT NULL DEFAULT 60,
  `break_type` VARCHAR(20) NOT NULL DEFAULT 'FLEXIBLE',
  `lunch_break_start` TIME NOT NULL DEFAULT '13:30:00',
  `lunch_break_end` TIME NOT NULL DEFAULT '14:15:00',
  `tea_break_start` TIME NOT NULL DEFAULT '16:30:00',
  `tea_break_end` TIME NOT NULL DEFAULT '16:45:00',
  `min_half_day_hours` DECIMAL(3, 1) NOT NULL DEFAULT 4.0,
  `min_full_day_hours` DECIMAL(3, 1) NOT NULL DEFAULT 8.0,
  `allow_wfh` TINYINT(1) NOT NULL DEFAULT 1,
  `max_wfh_days_monthly` INT NOT NULL DEFAULT 4,
  `require_wfh_approval` TINYINT(1) NOT NULL DEFAULT 1,
  `casual_leave_quota` INT NOT NULL DEFAULT 8,
  `sick_leave_quota` INT NOT NULL DEFAULT 6,
  `paid_leave_quota` INT NOT NULL DEFAULT 12,
  `allow_shoot_mode` TINYINT(1) NOT NULL DEFAULT 1,
  `allow_work_mode_choice` TINYINT(1) NOT NULL DEFAULT 0,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX `idx_company` (`company_id`)
) ENGINE=InnoDB;

-- 2.1 Multi-Tier Workplace Policies (Full-Time, Interns/Students, Directors/Leadership)
CREATE TABLE IF NOT EXISTS `company_policy_tiers` (
  `id` VARCHAR(50) PRIMARY KEY,
  `company_id` VARCHAR(36) NOT NULL,
  `tier_code` VARCHAR(50) NOT NULL, -- 'FULL_TIME', 'INTERN', 'DIRECTOR', 'CUSTOM'
  `tier_name` VARCHAR(100) NOT NULL,
  `description` VARCHAR(255) NULL,
  `shift_type` ENUM('FIXED', 'FLEXIBLE') DEFAULT 'FIXED',
  `shift_start_time` TIME DEFAULT '09:30:00',
  `shift_end_time` TIME DEFAULT '18:30:00',
  `grace_period_minutes` INT DEFAULT 15,
  `min_half_day_hours` DECIMAL(3, 1) DEFAULT 4.0,
  `min_full_day_hours` DECIMAL(3, 1) DEFAULT 8.0,
  `geofence_enforced` TINYINT(1) DEFAULT 1,
  `allowed_radius_meters` INT DEFAULT 150,
  `max_devices_per_employee` INT DEFAULT 1,
  `allow_device_reset_by_employee` TINYINT(1) DEFAULT 0,
  `allow_wfh` TINYINT(1) DEFAULT 1,
  `max_wfh_days_monthly` INT DEFAULT 4,
  `require_wfh_approval` TINYINT(1) DEFAULT 1,
  `max_breaks_per_day` INT DEFAULT 2,
  `max_break_minutes_total` INT DEFAULT 60,
  `break_type` VARCHAR(20) DEFAULT 'FLEXIBLE',
  `lunch_break_start` TIME DEFAULT '13:30:00',
  `lunch_break_end` TIME DEFAULT '14:15:00',
  `tea_break_start` TIME DEFAULT '16:30:00',
  `tea_break_end` TIME DEFAULT '16:45:00',
  `extra_break_windows` TEXT NULL,
  `casual_leave_quota` INT DEFAULT 8,
  `sick_leave_quota` INT DEFAULT 6,
  `paid_leave_quota` INT DEFAULT 12,
  `half_days_allowed_monthly` INT NOT NULL DEFAULT 0,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY `uk_company_tier` (`company_id`, `tier_code`)
) ENGINE=InnoDB;

-- 3. Office Geofence Locations (Default 150m radius)
CREATE TABLE IF NOT EXISTS `office_locations` (
  `id` VARCHAR(36) PRIMARY KEY,
  `company_id` VARCHAR(36) NULL,
  `name` VARCHAR(150) NOT NULL,
  `address` VARCHAR(255) NOT NULL,
  `latitude` DECIMAL(10, 8) NOT NULL,
  `longitude` DECIMAL(11, 8) NOT NULL,
  `radius_meters` INT DEFAULT 150,
  `wifi_ssid` VARCHAR(100) DEFAULT 'THRM-Corp-5G',
  `is_active` TINYINT(1) DEFAULT 1,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX `idx_company_id` (`company_id`)
) ENGINE=InnoDB;

-- 3. Employees (Identity, Password, Quick PIN, Registered Device)
CREATE TABLE IF NOT EXISTS `employees` (
  `id` VARCHAR(36) PRIMARY KEY,
  `company_id` VARCHAR(36) NULL,
  `employee_code` VARCHAR(50) NOT NULL UNIQUE,
  `name` VARCHAR(150) NOT NULL,
  `email` VARCHAR(150) NOT NULL UNIQUE,
  `phone` VARCHAR(20) NULL DEFAULT NULL UNIQUE,
  `password_hash` VARCHAR(255) NOT NULL,
  `pin_hash` VARCHAR(255) NULL,
  `department` VARCHAR(100) NOT NULL,
  `designation` VARCHAR(100) NOT NULL,
  `policy_tier_code` VARCHAR(50) DEFAULT 'FULL_TIME',
  `role` ENUM('EMPLOYEE', 'MANAGER', 'ADMIN') DEFAULT 'EMPLOYEE',
  `status` ENUM('ACTIVE', 'INACTIVE', 'ON_LEAVE') DEFAULT 'ACTIVE',
  `shift_name` VARCHAR(100) DEFAULT 'General Shift',
  `shift_start` TIME DEFAULT '09:30:00',
  `shift_end` TIME DEFAULT '18:30:00',
  `shift_custom` TINYINT(1) NOT NULL DEFAULT 0, -- 1 = own timings; 0 = follows the policy tier
  
  -- Anti-Proxy 1-Device Binding
  `registered_device_id` VARCHAR(100) NULL,
  `registered_device_name` VARCHAR(150) NULL,
  `device_registered_at` TIMESTAMP NULL,
  
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX `idx_email` (`email`),
  INDEX `idx_employee_code` (`employee_code`),
  INDEX `idx_device` (`registered_device_id`),
  INDEX `idx_company_id` (`company_id`)
) ENGINE=InnoDB;

-- 3. Persistent Mobile Sessions ('Remember Me')
CREATE TABLE IF NOT EXISTS `employee_sessions` (
  `id` VARCHAR(36) PRIMARY KEY,
  `employee_id` VARCHAR(36) NOT NULL,
  `refresh_token` VARCHAR(255) NOT NULL,
  `device_id` VARCHAR(100) NOT NULL,
  `device_name` VARCHAR(150) NULL,
  `ip_address` VARCHAR(45) NULL,
  `expires_at` TIMESTAMP NOT NULL,
  `last_active_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON DELETE CASCADE,
  INDEX `idx_session_token` (`refresh_token`),
  INDEX `idx_session_device` (`device_id`)
) ENGINE=InnoDB;

-- 4. Attendance Daily Roster Records
CREATE TABLE IF NOT EXISTS `attendance_records` (
  `id` VARCHAR(36) PRIMARY KEY,
  `employee_id` VARCHAR(36) NOT NULL,
  `work_date` DATE NOT NULL,
  `status` ENUM('PRESENT', 'LATE', 'HALF_DAY', 'ON_LEAVE', 'ABSENT') DEFAULT 'PRESENT',
  `status_override` VARCHAR(20) NULL, -- status set by hand by a director; wins over every calculated status
  `first_check_in` TIME NULL,
  `last_check_out` TIME NULL,
  `total_work_minutes` INT DEFAULT 0,
  `total_break_minutes` INT DEFAULT 0, 
  `in_office_minutes` INT DEFAULT 0,
  `out_of_office_minutes` INT DEFAULT 0,
  `current_work_mode` VARCHAR(20) DEFAULT 'OFFICE',
  `last_mode_switch_time` TIME NULL,
  `approval_status` VARCHAR(20) DEFAULT 'APPROVED',
  `approval_type` VARCHAR(20) DEFAULT 'NONE',
  `approval_token` VARCHAR(100) NULL,
  `approval_notes` TEXT NULL,
  `approved_by` VARCHAR(100) NULL,
  `approved_at` TIMESTAMP NULL,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY `uk_employee_work_date` (`employee_id`, `work_date`),
  FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON DELETE CASCADE
) ENGINE=InnoDB;

-- 5. Granular GPS-Verified Punches (In, Out, Breaks, Shoots)
CREATE TABLE IF NOT EXISTS `attendance_punches` (
  `id` VARCHAR(36) PRIMARY KEY,
  `employee_id` VARCHAR(36) NOT NULL,
  `attendance_record_id` VARCHAR(36) NULL,
  `punch_type` VARCHAR(30) NOT NULL,
  `work_mode` VARCHAR(20) DEFAULT 'OFFICE',
  `punch_timestamp` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  
  -- Mandatory GPS Verification (100m - 150m Geofence)
  `latitude` DECIMAL(10, 8) NOT NULL,
  `longitude` DECIMAL(11, 8) NOT NULL,
  `accuracy_meters` DECIMAL(6, 2) NULL,
  `distance_from_office_meters` DECIMAL(8, 2) NOT NULL,
  `is_geofence_verified` TINYINT(1) DEFAULT 1,
  
  -- Device & Network Audit (1-Device Rule Verification)
  `device_id` VARCHAR(100) NOT NULL,
  `device_name` VARCHAR(150) NULL,
  `network_ssid` VARCHAR(100) NULL,
  `ip_address` VARCHAR(45) NULL,
  `is_remote_exception` TINYINT(1) DEFAULT 0,
  `exception_reason` VARCHAR(255) NULL,
  
  FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON DELETE CASCADE,
  INDEX `idx_punch_employee` (`employee_id`),
  INDEX `idx_punch_timestamp` (`punch_timestamp`)
) ENGINE=InnoDB;

-- 6. Employee Leaves & Approvals (Casual, Sick, Paid, Half-Day, LOP)
CREATE TABLE IF NOT EXISTS `employee_leaves` (
  `id` VARCHAR(36) PRIMARY KEY,
  `company_id` VARCHAR(36) NOT NULL,
  `employee_id` VARCHAR(36) NOT NULL,
  `leave_type` ENUM('CASUAL', 'SICK', 'PAID', 'UNPAID', 'HALF_DAY') NOT NULL,
  `start_date` DATE NOT NULL,
  `end_date` DATE NOT NULL,
  `days_count` DECIMAL(3, 1) NOT NULL DEFAULT 1.0,
  `is_half_day` TINYINT(1) DEFAULT 0,
  `half_day_session` ENUM('FIRST_HALF', 'SECOND_HALF') NULL,
  `reason` VARCHAR(255) NULL,
  `status` ENUM('PENDING', 'APPROVED', 'REJECTED') DEFAULT 'APPROVED',
  `approval_token` VARCHAR(100) NULL,
  `approved_by` VARCHAR(36) NULL,
  `approved_at` TIMESTAMP NULL,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX `idx_leave_emp` (`employee_id`),
  INDEX `idx_leave_company` (`company_id`),
  INDEX `idx_leave_dates` (`start_date`, `end_date`),
  FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON DELETE CASCADE
) ENGINE=InnoDB;

-- 7. Password Reset Tokens (Email link with 1-hour expiration)
CREATE TABLE IF NOT EXISTS `password_reset_tokens` (
  `id` VARCHAR(36) PRIMARY KEY,
  `employee_id` VARCHAR(36) NOT NULL,
  `token_hash` VARCHAR(64) NOT NULL UNIQUE,
  `expires_at` DATETIME NOT NULL,
  `used` TINYINT(1) NOT NULL DEFAULT 0,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON DELETE CASCADE,
  INDEX `idx_token` (`token_hash`),
  INDEX `idx_employee` (`employee_id`)
) ENGINE=InnoDB;




-- Company logo shown in portal headers (uploaded by a director from Profile settings)
CREATE TABLE IF NOT EXISTS `company_logos` (
  `company_id` VARCHAR(36) PRIMARY KEY,
  `mime_type` VARCHAR(50) NOT NULL,
  `file_data` MEDIUMBLOB NOT NULL,
  `updated_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;
