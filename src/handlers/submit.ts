import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from 'aws-lambda'
import { randomUUID } from 'node:crypto'
import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import { DynamoDBDocumentClient, PutCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb'
import { SFNClient, StartExecutionCommand } from '@aws-sdk/client-sfn'
import { parseSubmitBody, requestBody } from '../lib/validate.js'

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}))
const sfn = new SFNClient({})
const TABLE = process.env.JOBS_TABLE!
const STATE_MACHINE = process.env.STATE_MACHINE_ARN!
const TTL_DAYS = 7

// POST /jobs  { "feedUrl": "https://...", "request": "Transcribe the latest episode" }
export const handler = async (event: APIGatewayProxyEventV2): Promise<APIGatewayProxyResultV2> => {
  const parsed = parseSubmitBody(requestBody(event))
  if (!parsed.ok) return json(400, { error: parsed.error })

  const jobId = randomUUID()
  const request = `${parsed.value.request} RSS feed: ${parsed.value.feedUrl}`
  const now = new Date()

  await ddb.send(new PutCommand({
    TableName: TABLE,
    Item: {
      jobId,
      status: 'PENDING',
      request,
      createdAt: now.toISOString(),
      ttl: Math.floor(now.getTime() / 1000) + TTL_DAYS * 86400,
    },
  }))

  try {
    await sfn.send(new StartExecutionCommand({
      stateMachineArn: STATE_MACHINE,
      name: jobId,
      input: JSON.stringify({ jobId, request }),
    }))
  } catch (err) {
    console.error('StartExecution failed', err)
    await ddb.send(new UpdateCommand({
      TableName: TABLE,
      Key: { jobId },
      UpdateExpression: 'SET #s = :s, errorInfo = :e',
      ExpressionAttributeNames: { '#s': 'status' },
      ExpressionAttributeValues: { ':s': 'FAILED', ':e': String(err) },
    }))
    return json(500, { jobId, status: 'FAILED', error: 'Could not start the job' })
  }

  return json(202, { jobId, status: 'PENDING' })
}

function json(statusCode: number, body: unknown): APIGatewayProxyResultV2 {
  return { statusCode, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
}
