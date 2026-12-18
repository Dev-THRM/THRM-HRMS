import { pool } from '../config/db';
import { resolveEffectiveRole, type AuthUser } from '../middleware/auth';

export interface ManageableAccount {
  id: string;
  name: string;
  email: string;
  isSelf: boolean;
}

/**
 * Who may manage whose account (change the name or email, create a password-reset link): directors manage their own
 * and their employees'. Another director's can only be managed by the company owner, and the owner's only
 * by the owner. Anything that lets someone into an account must check this, or a director could take it over.
 */
export async function loadManageableAccount(
  actor: AuthUser,
  employeeId: string
): Promise<{ target?: ManageableAccount; status?: number; message?: string }> {
  const id = String(employeeId || '').replace(/^admin-/, '');
  const isSelf = actor.ids.includes(id);
  const [empRows]: any = await pool.query('SELECT id, company_id, name, email, policy_tier_code FROM employees WHERE id = ? LIMIT 1', [id]);
  const [compRows]: any = await pool.query('SELECT id, admin_name, admin_email FROM companies WHERE id = ? LIMIT 1', [id]);
  const emp = empRows?.[0];
  const ownedCompany = compRows?.[0];

  if (!emp && !ownedCompany) return { status: 404, message: 'Employee not found.' };
  if (!isSelf) {
    if (!emp || !actor.companyId || emp.company_id !== actor.companyId) {
      return { status: 403, message: 'You do not have access to this employee.' };
    }
    if (ownedCompany) return { status: 403, message: "Only the company owner can manage the owner's account details." };
    if (resolveEffectiveRole(emp) === 'ADMIN' && actor.id !== actor.companyId) {
      return { status: 403, message: "Only the company owner can manage another director's account details." };
    }
  }
  return {
    target: {
      id,
      name: emp?.name || ownedCompany?.admin_name || 'there',
      email: String(emp?.email || ownedCompany?.admin_email || '').trim().toLowerCase(),
      isSelf,
    },
  };
}
