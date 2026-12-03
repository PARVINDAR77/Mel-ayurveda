export function getRoleDisplayName(role?: string | null): string {
  switch (role) {
    case 'SUPER_ADMIN':
      return 'Admin Control';
    case 'SALESPERSON':
      return 'Sales Consultant';
    case 'APPROVAL_OFFICER':
      return 'Confirmation Team';
    case 'PENDING_REVIEWER':
      return 'Confirmation Reviewer';
    case 'BILLING_EXECUTIVE':
      return 'Billing Desk';
    case 'MANAGEMENT':
      return 'Courier Tracking';
    case 'FOLLOWUP_EXECUTIVE':
      return 'Resell Team';
    default:
      return role ? role.replace(/_/g, ' ') : '';
  }
}
