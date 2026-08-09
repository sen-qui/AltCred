import sys
import json
from pydantic import BaseModel
from ollama import chat

# 1. Define the exact Pydantic schema your frontend expects
class Action(BaseModel):
    text: str
    impact: str

class Priority(BaseModel):
    title: str
    body: str

class AIInsights(BaseModel):
    summary: str
    priority: Priority
    actions: list[Action]

def get_ai_credit_advice(metrics_str: str):
    system_prompt = """
    You are a strict financial advisor for a credit-invisible user. 
    Analyze the provided JSON metrics.
    1. Write a 1-sentence summary of their financial health.
    2. Identify the single most urgent priority (Priority title and short body).
    3. Create exactly 3 actionable steps to improve their score. The 'impact' should be formatted like '+15 pts' or 'High Impact'.
    """
    
    try:
        response = chat(
            model='qwen2.5',
            messages=[
                {'role': 'system', 'content': system_prompt},
                {'role': 'user', 'content': f"User Metrics: {metrics_str}"}
            ],
            # Force Qwen to use the exact UI schema
            format=AIInsights.model_json_schema(),
            options={'temperature': 0.0} 
        )
        
        # CRITICAL: Print ONLY the raw JSON string. 
        # Any other text (like "Connecting...") will crash the Node.js parser!
        print(response.message.content)
        
    except Exception as e:
        # If the AI fails, print a fallback JSON that the frontend can safely render
        fallback = {
            "summary": "AI Engine is temporarily offline.",
            "priority": {
                "title": "System Error", 
                "body": f"Could not connect to local AI: {e}"
            },
            "actions": [
                {"text": "Ensure Ollama is running in the background", "impact": "System"}
            ]
        }
        print(json.dumps(fallback))

if __name__ == "__main__":
    # Node.js passes the metrics as a command line argument (sys.argv[1])
    if len(sys.argv) > 1:
        input_metrics = sys.argv[1]
    else:
        # Fallback test metrics if run manually in the terminal
        input_metrics = '{"paymentReliability": 90, "incomeStability": 82, "spendingStability": 64}'
        
    get_ai_credit_advice(input_metrics)