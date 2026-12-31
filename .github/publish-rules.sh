#!/usr/bin/env bash
# Run by workflows/publish-rules.yml: swaps GitHub's identity token for a 5 minute Google one,
# uploads firestore.rules, then makes that upload the live version.
set -euo pipefail

# Prints Google's answer, or on failure sends its reason to the log and stops.
post() {
  local answer
  answer=$(curl -sS --fail-with-body -H 'Content-Type: application/json' "$@") || { echo "$answer" >&2; return 1; }
  echo "$answer"
}
api=https://firebaserules.googleapis.com/v1

github_token=$(curl -sS --fail-with-body -H "Authorization: Bearer $ACTIONS_ID_TOKEN_REQUEST_TOKEN" \
  "$ACTIONS_ID_TOKEN_REQUEST_URL&audience=https:$PROVIDER" | jq -er .value)

federated_token=$(jq -n --arg token "$github_token" --arg audience "$PROVIDER" '{
    grantType: "urn:ietf:params:oauth:grant-type:token-exchange",
    requestedTokenType: "urn:ietf:params:oauth:token-type:access_token",
    subjectTokenType: "urn:ietf:params:oauth:token-type:jwt",
    scope: "https://www.googleapis.com/auth/cloud-platform",
    audience: $audience, subjectToken: $token}' \
  | post --data-binary @- https://sts.googleapis.com/v1/token | jq -er .access_token)
echo "::add-mask::$federated_token"

# The rules service refuses that token directly, so use it to act as the account that may only publish rules.
google_token=$(echo '{"scope": ["https://www.googleapis.com/auth/firebase"], "lifetime": "300s"}' \
  | post -H "Authorization: Bearer $federated_token" --data-binary @- \
    "https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/$ACCOUNT:generateAccessToken" | jq -er .accessToken)
echo "::add-mask::$google_token"

ruleset=$(jq -n --rawfile rules firestore.rules '{source: {files: [{name: "firestore.rules", content: $rules}]}}' \
  | post -H "Authorization: Bearer $google_token" --data-binary @- "$api/$PROJECT/rulesets" | jq -er .name)

jq -n --arg name "$PROJECT/releases/cloud.firestore" --arg ruleset "$ruleset" '{release: {name: $name, rulesetName: $ruleset}}' \
  | post -X PATCH -H "Authorization: Bearer $google_token" --data-binary @- "$api/$PROJECT/releases/cloud.firestore"
echo "Published $ruleset"
