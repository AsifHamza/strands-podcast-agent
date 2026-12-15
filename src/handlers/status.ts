import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from 'aws-lambda'
import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import { DynamoDBDocumentClient, GetCommand } from '@aws-sdk/lib-dynamodb'
import { isJobId } from '../lib/validate.js'

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}))
const TABLE = process.env.JOBS_TABLE!

// GET /jobs/{id}
export const handler = async (event: APIGatewayProxyEventV2): Promise<APIGatewayProxyResultV2> => {
  const jobId = event.pathParameters?.id
  if (!isJobId(jobId)) return json(400, { error: 'id must be a job ID returned by POST /jobs' })

  const { Item } = await ddb.send(new GetCommand({ TableName: TABLE, Key: { jobId } }))
  if (!Item) return json(404, { error: 'Job not found' })

  const { ttl: _ttl, ...job } = Item
  return json(200, job)
}

function json(statusCode: number, body: unknown): APIGatewayProxyResultV2 {
  return { statusCode, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
}
