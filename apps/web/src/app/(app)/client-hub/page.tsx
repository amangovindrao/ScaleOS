'use client';

import { useAccess } from '@/components/flow/access';
import { ConfirmAction, Loaded, NotInPlan, Panel, Row, Rows, joined } from '@/components/flow/kit';
import { EmptyState, NoAccess, PageHeader, StatusBadge } from '@/components/ui';
import { LINK_READ_PERMISSIONS, LINK_SCOPES, post } from '@/lib/flow';
import type { ClientLink } from '@/lib/flow-types';
import { useApi } from '@/lib/use-resource';

const TARGET: Record<ClientLink['scope'], (id: string) => string> = {
  proposal: (id) => `/proposals/${id}`,
  contract: (id) => `/contracts/${id}`,
  change_order: () => '/projects',
  invoice: (id) => `/money/${id}`,
};

export default function ClientHubPage() {
  const { day, can, hasFeature } = useAccess();
  const allowed = LINK_READ_PERMISSIONS.some((key) => can(key));
  const enabled = hasFeature('portal.client_hub');
  const resource = useApi<{ items: ClientLink[] }>(allowed && enabled ? '/client-links' : null);
  return (
    <div className="space-y-6">
      <PageHeader
        title="Client Hub"
        description="Private links you have sent. Turn one off if it should stop working."
      />
      {!allowed ? (
        <NoAccess what="client links" role="Sales & CRM Manager" />
      ) : !enabled ? (
        <NotInPlan what="the client hub" />
      ) : (
        <Loaded resource={resource} title="We couldn’t load client links">
          {(data) =>
            data.items.length === 0 ? (
              <EmptyState
                icon="hub"
                title="No links yet"
                description="Send a proposal, contract, change request or invoice to create one."
              />
            ) : (
              <Panel title="Links" flush>
                <Rows label="Client links">
                  {data.items.map((link) => {
                    const scope = LINK_SCOPES[link.scope];
                    return (
                      <Row
                        key={link.id}
                        title={link.title || scope.label}
                        href={TARGET[link.scope](link.targetId)}
                        meta={joined(
                          scope.label,
                          link.recipientEmail,
                          `Expires ${day(link.expiresAt)}`,
                          `${link.viewCount} views`,
                        )}
                        aside={<StatusBadge status={link.state} />}
                      >
                        {link.state === 'active' && can(scope.manage) ? (
                          <ConfirmAction
                            label="Revoke"
                            small
                            danger
                            title="Turn this link off?"
                            message="The client will no longer be able to open it. You can send the document again to get a new link."
                            onConfirm={async () => {
                              await post(`/client-links/${link.id}/revoke`);
                              resource.reload();
                            }}
                          />
                        ) : null}
                      </Row>
                    );
                  })}
                </Rows>
              </Panel>
            )
          }
        </Loaded>
      )}
    </div>
  );
}
